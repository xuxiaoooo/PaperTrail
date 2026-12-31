import io
import json
import unittest
import sys
import tempfile
import time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock,patch
import portal_sync
from browser_runtime import ReaderWorker, ReaderDisconnected, close_profile, read_with_browser


def child(reads=5):
    p=Mock()
    p.stdin=io.StringIO()
    p.stdout=io.StringIO((json.dumps({'ok':True,'rows':[]})+'\n')*reads)
    p.poll.return_value=None
    return p


class BrowserRuntimeTests(unittest.TestCase):
    def test_broken_input_pipe_is_reaped_even_when_close_also_fails(self):
        p=child(0)
        p.stdin=Mock(closed=False)
        p.stdin.flush.side_effect=BrokenPipeError()
        p.stdin.close.side_effect=BrokenPipeError()
        worker=ReaderWorker('node','reader.mjs')
        with patch('browser_runtime.subprocess.Popen',return_value=p), self.assertRaises(ReaderDisconnected):
            worker.read({'login_url':'https://example.test/journal','username':'fixture'},1)
        self.assertIsNone(worker.process)
        p.wait.assert_called_once()
        self.assertTrue(p.stdout.closed)

    def test_changing_journal_platform_uses_the_new_reader_for_the_same_profile(self):
        request={'profile_dir':'synthetic-test-profile','login_url':'https://example.test/first','username':'fixture'}
        self.addCleanup(close_profile,request['profile_dir'])
        first,second=child(1),child(1)
        with patch('browser_runtime.subprocess.Popen',side_effect=[first,second]) as start:
            read_with_browser('node','first.mjs',request,1)
            read_with_browser('node','next.mjs',dict(request,login_url='https://example.test/next'),1)
            self.assertEqual(start.call_args.args[0],['node','next.mjs'])
            self.assertTrue(first.stdin.closed)
            self.assertTrue(json.loads(second.stdin.getvalue())['reset_session'])

    def test_idle_worker_exits_and_next_read_starts_a_new_process(self):
        with tempfile.TemporaryDirectory() as folder:
            script=Path(folder)/'reader.py'
            script.write_text('import sys,json\nfor line in sys.stdin:\n json.loads(line)\n print(json.dumps({"ok":True,"rows":[]}),flush=True)\n')
            worker=ReaderWorker(sys.executable, script, idle_seconds=0.15)
            request={'login_url':'https://example.test/journal','username':'fixture'}
            try:
                self.assertTrue(json.loads(worker.read(request,3).stdout)['ok'])
                first=worker.process
                deadline=time.monotonic()+3
                while worker.process is not None and time.monotonic()<deadline:
                    time.sleep(0.03)
                self.assertIsNone(worker.process)
                self.assertIsNotNone(first.poll())
                self.assertTrue(json.loads(worker.read(request,3).stdout)['ok'])
                self.assertNotEqual(first.pid, worker.process.pid)
            finally:
                worker.close()

    def test_repeated_requests_reuse_one_account_process_and_eof_closes_it(self):
        p=child()
        worker=ReaderWorker('node','reader.mjs')
        request={'login_url':'https://example.test/journal','username':'author','password':'synthetic'}
        with patch('browser_runtime.subprocess.Popen',return_value=p) as start:
            with ThreadPoolExecutor(max_workers=5) as pool:
                results=list(pool.map(lambda _:worker.read(request,30),range(5)))
            start.assert_called_once()
            self.assertTrue(all(json.loads(r.stdout)['ok'] for r in results))
            requests=[json.loads(line) for line in p.stdin.getvalue().splitlines()]
            self.assertTrue(all(r['keep_browser'] for r in requests))
            worker.close()
        self.assertTrue(p.stdin.closed)
        self.assertTrue(p.stdout.closed)

    def test_changed_account_identity_restarts_and_resets_the_login(self):
        first,second=child(1),child(1)
        worker=ReaderWorker('node','reader.mjs')
        request={'login_url':'https://example.test/journal','username':'first'}
        with patch('browser_runtime.subprocess.Popen',side_effect=[first,second]) as start:
            worker.read(request,30)
            worker.read(dict(request,username='second'),30)
            self.assertEqual(start.call_count,2)
            self.assertTrue(first.stdin.closed)
            self.assertTrue(json.loads(second.stdin.getvalue())['reset_session'])
            worker.close()


class ReaderRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.account={'id':'test','username':'author','has_password':True}
        self.journal={'name':'Example','login_url':'https://mc.manuscriptcentral.com/example'}
        self.data=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(portal_sync,'node_path',return_value='node'))
        self.enterContext(patch.object(portal_sync,'browser_module',return_value=Path(__file__)))
        self.enterContext(patch.object(portal_sync.credential_store,'get',return_value='synthetic'))
        self.pause=self.enterContext(patch.object(portal_sync.time,'sleep'))

    def read(self, **options):
        return portal_sync.read_account(self.account,self.journal,[],self.data,**options)

    def test_disconnected_reader_starts_fresh_and_reuses_the_time_budget(self):
        self.addCleanup(close_profile,self.data/'browser-profiles/test-chrome')
        first,second=child(0),child(1)
        with patch('browser_runtime.subprocess.Popen',side_effect=[first,second]) as start, \
                patch.object(portal_sync,'read_with_browser',wraps=read_with_browser) as reader, \
                patch.object(portal_sync.time,'monotonic',side_effect=[0,65]):
            self.assertEqual(self.read(),[])
            self.assertEqual(start.call_count,2)
            self.assertTrue(first.stdout.closed)
            self.assertEqual(reader.call_args.args[-1],115)
            self.assertEqual(reader.call_args.args[2]['password'],'')

    def test_network_reconnect_once_then_show_the_connection_error(self):
        unavailable=Mock(stdout='{"ok":false,"code":"site_unavailable"}')
        with patch.object(portal_sync,'read_with_browser',return_value=unavailable) as reader:
            with self.assertRaisesRegex(portal_sync.PortalError,'无法连接'):
                self.read()
            self.assertEqual(reader.call_count,2)
        with patch.object(portal_sync.subprocess,'run',return_value=unavailable) as run:
            with self.assertRaisesRegex(portal_sync.PortalError,'无法连接'):
                self.read(interactive=True)
            run.assert_called_once()
        self.pause.assert_called_once()

    def test_never_retry_bad_credentials_verification_or_malformed_results(self):
        for result in ('{"ok":false,"code":"invalid_credentials"}','{"ok":false,"code":"verification_required"}',
                       '{"ok":false,"code":"login_incomplete"}','{"ok":true,"rows":[{}]}','[]','{'):
            with self.subTest(result=result), patch.object(portal_sync,'read_with_browser',return_value=Mock(stdout=result)) as reader:
                with self.assertRaises(portal_sync.PortalError):
                    self.read()
                reader.assert_called_once()
        self.pause.assert_not_called()


if __name__=='__main__':unittest.main()
