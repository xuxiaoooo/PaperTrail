import json
import sys
import tempfile
from pathlib import Path
import unittest

from browser_runtime import close_profile, close_sites, open_site_with_browser, _site_sessions


class OpenSiteProcessTest(unittest.TestCase):
    def tearDown(self):
        close_sites()

    def test_next_click_replaces_disconnected_window_but_keeps_a_verification_window(self):
        with tempfile.TemporaryDirectory() as directory:
            script=Path(directory)/'reader.py'
            script.write_text('import json,sys\n'
                'request=json.loads(sys.stdin.readline())\n'
                'print(json.dumps({"ok":False,"code":request["code"]}),flush=True)\n'
                'sys.stdin.read()\n')
            profile=str(Path(directory)/'account-site')
            payload={'profile_dir':profile,'login_method':'password','code':'site_unavailable'}
            open_site_with_browser(sys.executable,script,payload,5)
            stale=_site_sessions[profile]
            payload['code']='verification_required'
            next_try=open_site_with_browser(sys.executable,script,payload,5)
            self.assertEqual(json.loads(next_try.stdout)['code'],'verification_required')
            self.assertIsNotNone(stale.poll())
            verifying=_site_sessions[profile]
            again=open_site_with_browser(sys.executable,script,payload,5)
            self.assertTrue(json.loads(again.stdout)['already_open'])
            self.assertIs(_site_sessions[profile],verifying)

    def test_password_reader_stays_open_until_profile_closes(self):
        with tempfile.TemporaryDirectory() as directory:
            script=Path(directory)/'reader.py'
            script.write_text('import json,sys\n'
                'request=json.loads(sys.stdin.readline())\n'
                'print(json.dumps({"ok":request["open_site"],"rows":[]}),flush=True)\n'
                'sys.stdin.read()\n')
            profile=str(Path(directory)/'account-site')
            payload={'profile_dir':profile,'login_method':'password'}
            result=open_site_with_browser(sys.executable,script,payload,5)
            self.assertTrue(__import__('json').loads(result.stdout)['ok'])
            self.assertIsNone(_site_sessions[profile].poll())
            again=open_site_with_browser(sys.executable,script,payload,5)
            self.assertTrue(__import__('json').loads(again.stdout)['already_open'])
            close_profile(profile)
            self.assertNotIn(profile,_site_sessions)

    def test_sso_reader_receives_eof_and_stays_open(self):
        with tempfile.TemporaryDirectory() as directory:
            script=Path(directory)/'reader.py'
            script.write_text('import json,sys,time\n'
                'request=json.loads(sys.stdin.read())\n'
                'print(json.dumps({"ok":request["open_site"],"rows":[]}),flush=True)\n'
                'time.sleep(30)\n')
            profile=str(Path(directory)/'sso-site')
            result=open_site_with_browser(sys.executable,script,
                {'profile_dir':profile,'login_method':'elsevier'},5)
            self.assertTrue(__import__('json').loads(result.stdout)['ok'])
            self.assertIsNone(_site_sessions[profile].poll())
