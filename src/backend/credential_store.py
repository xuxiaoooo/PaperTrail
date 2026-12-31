"""OS-protected credentials, separate from the portable manuscript database."""
import json
import os
from pathlib import Path
import subprocess
import sys


def helper_path():
    return Path(os.environ.get('PAPERTRAIL_KEYCHAIN_HELPER',
        str(Path(__file__).resolve().parents[2] / 'build/runtime/macos-arm64/keychain-helper')))


def ready():
    return sys.platform == 'darwin' and helper_path().is_file()


def _keychain(operation, account, password='', label=''):
    if not ready():
        raise ValueError('系统密码组件未准备好，请重新安装 PaperTrail')
    request = {'operation': operation, 'account': account}
    if operation == 'save':
        request.update(password=password, label=label)
    elif operation == 'migrate':
        request['label'] = label
    result = subprocess.run([str(helper_path())], input=json.dumps(request),
        text=True, encoding='utf-8', capture_output=True, timeout=45)
    if result.returncode:
        raise ValueError('未能访问系统保存的密码，请解锁钥匙串或重新填写密码')
    return result.stdout


def save(account, password, label=''):
    if not isinstance(password, str) or len(password) > 4096:
        raise ValueError('密码格式有误')
    if not password:
        return False
    _keychain('save', account, password, label)
    return True


def get(account):
    return _keychain('get', account)


def migrate(account, label=''):
    return _keychain('migrate', account, label=label).strip()


def delete(account):
    _keychain('delete', account)
