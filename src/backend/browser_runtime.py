"""Reuse nearby reads, then release each account's browser after a short idle period."""
import atexit
import json
from pathlib import Path
import queue
import subprocess
import threading

_workers = {}
_site_sessions = {}
_site_outcomes = {}
_lock = threading.Lock()


class ReaderDisconnected(RuntimeError):
    """A background reader vanished before replying."""


class ReaderWorker:
    def __init__(self, node, reader, idle_seconds=30):
        self.node, self.reader = node, str(reader)
        self.process = None
        self.owner = None
        self.output = None
        self.lock = threading.Lock()
        self.idle_seconds = idle_seconds
        self.idle_timer = None

    def cancel_idle(self):
        if self.idle_timer:
            self.idle_timer.cancel()
            self.idle_timer = None

    def release_when_idle(self):
        def release():
            with self.lock:
                if self.idle_timer is timer:
                    self.close()
        timer = threading.Timer(self.idle_seconds, release)
        timer.daemon = True
        self.idle_timer = timer
        timer.start()

    def read(self, payload, timeout, *, node=None, reader=None):
        with self.lock:
            self.cancel_idle()
            owner = (payload['login_url'], payload['username'])
            changed = self.owner is not None and self.owner != owner
            # Editing a journal can change the reader while keeping the profile path.
            command = (node or self.node, str(reader or self.reader))
            if changed or command != (self.node, self.reader) or self.process and self.process.poll() is not None:
                self.close()
            self.node, self.reader = command
            if not self.process:
                self.process = subprocess.Popen([self.node, self.reader], stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding='utf-8')
                self.output = queue.Queue()
                stream, output = self.process.stdout, self.output
                def drain():
                    try:
                        for line in stream:
                            output.put(line)
                    except (OSError, ValueError):
                        pass
                    finally:
                        output.put(None)
                threading.Thread(target=drain, daemon=True).start()
            request = dict(payload, keep_browser=True, reset_session=changed)
            try:
                self.process.stdin.write(json.dumps(request) + '\n')
                self.process.stdin.flush()
                line = self.output.get(timeout=timeout)
            except (OSError, ValueError):
                self._disconnected()
            except queue.Empty:
                self.close()
                raise subprocess.TimeoutExpired([self.node,self.reader], timeout) from None
            if not line:
                self._disconnected()
            self.owner = owner
            self.release_when_idle()
            return subprocess.CompletedProcess([self.node,self.reader], 0, stdout=line, stderr='')

    def _disconnected(self):
        cancelled = self.process.stdin.closed
        self.close()
        if cancelled:
            raise RuntimeError('读取已取消') from None
        raise ReaderDisconnected('浏览器连接中断，请稍后重试') from None

    def close(self):
        self.cancel_idle()
        if self.process:
            if not self.process.stdin.closed:
                try:
                    self.process.stdin.close()
                except OSError:
                    pass  # A failed flush can also fail during close.
            try:
                self.process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.process.terminate()
                try:
                    self.process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    self.process.kill()
                    self.process.wait()
            self.process.stdout.close()
        self.process = None


def read_with_browser(node, reader, payload, timeout):
    key = payload['profile_dir']
    with _lock:
        worker = _workers.setdefault(key, ReaderWorker(node, reader))
    return worker.read(payload, timeout, node=node, reader=reader)


def close_profile(profile_dir):
    with _lock:
        worker = _workers.pop(str(profile_dir), None)
        site = _site_sessions.pop(str(profile_dir), None)
        _site_outcomes.pop(str(profile_dir), None)
    if worker:
        with worker.lock:
            worker.close()
    if site:
        _stop_site(site)


def _stop_site(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
    for stream in (process.stdin, process.stdout):
        if stream and not stream.closed:
            try:
                stream.close()
            except OSError:
                pass


def open_site_with_browser(node, reader, payload, timeout=360):
    """Log in inside an account-specific Chrome window and leave it open."""
    key = str(payload['profile_dir'])
    with _lock:
        current = _site_sessions.get(key)
        if current and current.poll() is None:
            previous = _site_outcomes.get(key, {'ok':False, 'code':'login_incomplete'})
            # A second explicit click can reconnect a failed launch. Keep live
            # verification windows open so users don't lose an in-progress login.
            if previous.get('code') not in ('site_unavailable', 'browser_unavailable', 'window_closed'):
                return subprocess.CompletedProcess([node, str(reader)], 0,
                    stdout=json.dumps({**previous, 'already_open':True}), stderr='')
        if current:
            _site_sessions.pop(key)
            _site_outcomes.pop(key, None)
            _stop_site(current)
        process = subprocess.Popen([node, str(reader)], stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding='utf-8')
        _site_sessions[key] = process

    output = queue.Queue(maxsize=1)
    def read_reply():
        try:
            output.put(process.stdout.readline())
        except (OSError, ValueError):
            output.put(None)
    reader_thread = threading.Thread(target=read_reply, daemon=True)
    reader_thread.start()

    def reap():
        process.wait()
        reader_thread.join()
        with _lock:
            if _site_sessions.get(key) is process:
                _site_sessions.pop(key)
                _site_outcomes.pop(key, None)
        if process.stdout and not process.stdout.closed:
            process.stdout.close()

    threading.Thread(target=reap, daemon=True).start()
    try:
        request = dict(payload, keep_browser=True, open_site=True)
        process.stdin.write(json.dumps(request) + '\n')
        process.stdin.flush()
        if payload['login_method'] in ('orcid', 'elsevier'):
            process.stdin.close()  # These readers consume stdin through EOF.
        line = output.get(timeout=timeout)
        if not line:
            raise RuntimeError('投稿网站窗口未能完成登录，请重试')
        outcome = json.loads(line)
        if not isinstance(outcome, dict) or not isinstance(outcome.get('ok'), bool):
            raise RuntimeError('投稿网站窗口未能完成登录，请重试')
        with _lock:
            if _site_sessions.get(key) is process:
                _site_outcomes[key] = outcome
        return subprocess.CompletedProcess([node, str(reader)], 0, stdout=line, stderr='')
    except (OSError, ValueError, queue.Empty):
        close_profile(key)
        raise RuntimeError('投稿网站窗口未能启动，请重试') from None
    except RuntimeError:
        close_profile(key)
        raise


def close_browsers():
    with _lock:
        workers = list(_workers.values())
    for worker in workers:
        process = worker.process
        if process and not process.stdin.closed:
            try:
                process.stdin.close()
            except OSError:
                pass
    for worker in workers:
        with worker.lock:
            worker.close()


def close_sites():
    with _lock:
        sites = list(_site_sessions.values())
        _site_sessions.clear()
        _site_outcomes.clear()
    for process in sites:
        _stop_site(process)


def close_account_sites(account_id):
    with _lock:
        profiles = [key for key in _site_sessions if Path(key).name.startswith(account_id + '-')]
    for profile in profiles:
        close_profile(profile)


atexit.register(close_browsers)
atexit.register(close_sites)
