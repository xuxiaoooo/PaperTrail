"""Read-only journal connectors used by the local dashboard."""
import json
import credential_store
from platform_runtime import node_path, browser_module, reader_path as runtime_reader_path
import re
import subprocess
import time
from browser_runtime import ReaderDisconnected, read_with_browser, open_site_with_browser, close_profile
from urllib.parse import urlsplit

class PortalError(Exception):
    def __init__(self, message, code=''):
        super().__init__(message)
        self.code = code


def is_scholarone(login_url):
    url = urlsplit(login_url)
    return (url.scheme == 'https' and not url.username and not url.password
            and bool(re.fullmatch(r'mc\d*\.manuscriptcentral\.com', url.netloc.casefold()))
            and bool(re.fullmatch(r'/[A-Za-z0-9][A-Za-z0-9_-]*/?', url.path)))


def is_editorial_manager(login_url):
    url = urlsplit(login_url)
    return (url.scheme == 'https' and not url.username and not url.password
            and url.netloc.casefold() == 'www.editorialmanager.com'
            and bool(re.fullmatch(r'/[A-Za-z0-9_-]+(?:/(?:default2?\.aspx|login\.asp))?/?', url.path, re.I)))


def is_wiley(login_url):
    url = urlsplit(login_url)
    return (url.scheme == 'https' and not url.username and not url.password and not url.port
            and url.hostname in ('authors.wiley.com', 'submission.wiley.com')
            and bool(re.fullmatch(r'/(?:dashboard/)?journal/[A-Za-z0-9_-]+/?', url.path)))


def is_ieee_portal(login_url):
    url = urlsplit(login_url)
    return (url.scheme == 'https' and not url.username and not url.password and not url.port
            and url.hostname == 'ieee.submission.researchexchange.com'
            and bool(re.fullmatch(r'/submission(?:/dashboard(?:/[A-Za-z0-9_-]+)?)?/?', url.path)))


def is_mdpi_susy(login_url):
    url = urlsplit(login_url)
    return (url.scheme == 'https' and not url.username and not url.password and not url.port
            and url.hostname == 'susy.mdpi.com' and
            url.path.rstrip('/') in ('', '/user/myprofile', '/user/manuscripts', '/user/manuscripts/status'))


def platform_name(login_url):
    for check, name in ((is_scholarone, 'ScholarOne'),
                        (is_editorial_manager, 'Editorial Manager'),
                        (is_wiley, 'Wiley Research Exchange'),
                        (is_ieee_portal, 'IEEE Research Exchange'),
                        (is_mdpi_susy, 'MDPI SuSy')):
        if check(login_url):
            return name
    return ''


def supported(login_url, login_method='password', platform=''):
    if is_editorial_manager(login_url):
        return login_method in ('password', 'orcid', 'elsevier')
    return login_method == 'password' and (is_scholarone(login_url) or is_wiley(login_url)
                                           or is_ieee_portal(login_url) or is_mdpi_susy(login_url))


def _read_portal(node, reader, payload, sso, open_site):
    """Allow one reconnect for transient background failures within the original deadline."""
    interactive = payload['interactive']
    timeout = 360 if interactive else 180
    deadline = time.monotonic() + timeout
    for attempt in range(2):
        if attempt:
            close_profile(payload['profile_dir'])
            time.sleep(1)
            timeout = deadline - time.monotonic()
            if timeout <= 0:
                raise subprocess.TimeoutExpired([node, str(reader)], 180)
        try:
            if open_site:
                result = open_site_with_browser(node, reader, payload)
            elif not interactive and not sso:
                result = read_with_browser(node, reader, payload, timeout)
            else:
                if not attempt:
                    close_profile(payload['profile_dir'])
                result = subprocess.run([node, str(reader)], input=json.dumps(payload),
                                        text=True, encoding='utf-8', capture_output=True, timeout=timeout)
        except ReaderDisconnected:
            if attempt or interactive:
                raise
            continue
        try:
            outcome = json.loads(result.stdout)
        except (TypeError, ValueError):
            raise PortalError('浏览器读取未完成，请重试') from None
        if not isinstance(outcome, dict) or not isinstance(outcome.get('ok'), bool):
            raise PortalError('浏览器返回内容不完整，现有记录已保留')
        if outcome['ok']:
            rows = outcome.get('rows')
            if not isinstance(rows, list) or any(
                    not isinstance(row, dict) or not all(isinstance(row.get(key), str) and row[key].strip()
                                                        for key in ('number', 'raw_status')) for row in rows):
                raise PortalError('稿件列表格式异常，现有记录已保留')
            return outcome
        if not isinstance(outcome.get('code'), str):
            raise PortalError('浏览器返回内容不完整，现有记录已保留')
        if attempt or interactive or outcome['code'] != 'site_unavailable':
            return outcome


def read_account(account, journal, tracked, data_dir, interactive=False, connect_only=False, open_site=False):
    if open_site:
        interactive = True
        connect_only = True
    login_method = account.get('login_method', 'password')
    if not supported(journal['login_url'], login_method, journal.get('platform', '')):
        raise PortalError('这个期刊的自动读取尚未接入')
    orcid = login_method == 'orcid'
    elsevier = login_method == 'elsevier'
    sso = orcid or elsevier
    provider = 'Elsevier' if elsevier else 'ORCID'
    scholarone = is_scholarone(journal['login_url'])
    wiley = is_wiley(journal['login_url'])
    ieee = is_ieee_portal(journal['login_url'])
    mdpi = is_mdpi_susy(journal['login_url'])
    if not sso and not account['has_password']:
        raise PortalError('请先为此账号保存登录密码')
    try:
        node = node_path()
    except RuntimeError as exc:
        raise PortalError(str(exc)) from None
    module = browser_module()
    if not module.is_file():
        raise PortalError('期刊读取组件缺失，请重新安装 PaperTrail')
    password = ''
    if account['has_password']:
        try:
            password = credential_store.get(account['id'])
        except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
            raise PortalError(str(exc)) from None
    profile_name = account['id']
    legacy_profile_name = None
    if sso:
        suffix = '-' + login_method
        profile_name += suffix + '-chrome'
        legacy_profile_name = account['id'] + suffix + '-firefox'
    elif scholarone:
        profile_name += '-chrome'
        legacy_profile_name = account['id'] + '-firefox'
    if account.get('session_generation'):
        profile_name += '-' + account['session_generation']
        if legacy_profile_name:
            legacy_profile_name += '-' + account['session_generation']
    primary_profile_name = profile_name
    if open_site:
        profile_name += '-site'
    session_source = primary_profile_name if open_site else legacy_profile_name
    payload = {
        'login_url': journal['login_url'], 'username': account['username'],
        'password': password, 'journal_name': journal['name'], 'tracked': [
            {'number':p['number'], 'title_en':p['title_en']} for p in tracked],
        'browser_module': str(module),
        'profile_dir': str(data_dir / 'browser-profiles' / profile_name),
        'legacy_session_dir': str(data_dir / 'browser-profiles' / session_source)
        if session_source else '',
        'interactive': interactive, 'connect_only': connect_only, 'login_method': login_method,
    }
    password = ''
    try:
        reader = ('mdpi_reader.mjs' if mdpi else 'research_exchange_reader.mjs' if ieee else 'wiley_reader.mjs' if wiley else 'elsevier_reader.mjs' if elsevier
                  else 'cep_reader.mjs' if orcid else 'editorial_manager_reader.mjs'
                  if is_editorial_manager(journal['login_url']) else 'scis_reader.mjs')
        outcome = _read_portal(node, runtime_reader_path(reader), payload, sso, open_site)
    except RuntimeError as exc:
        raise PortalError(str(exc)) from None
    except subprocess.TimeoutExpired:
        raise PortalError('期刊网站响应超时，请稍后重试。现有记录已保留') from None
    except OSError:
        raise PortalError('未能启动期刊读取组件，请重新打开 PaperTrail 或检查安装是否完整') from None
    finally:
        payload['password'] = ''
    if not outcome.get('ok'):
        messages = {
            'verification_required':'网站要求人工验证，请点击“打开验证窗口”完成验证，现有记录已保留',
            'login_incomplete':'期刊登录未完成，请核对账号密码，或点击“打开验证窗口”处理网站验证',
            'invalid_credentials':'期刊网站提示用户名或密码不匹配，请检查账号密码（注意英文与中文标点）',
            'credentials_rejected':('IEEE 提示账号或密码不正确。该入口需要 IEEE 账号密码，请在账号管理中修改后重试'
                                    if ieee else '期刊网站提示账号或密码不正确，请在账号管理中修改后重试'),
            'account_unavailable':'期刊网站提示账号暂不可用，请打开投稿网站查看账号提示',
            'browser_unavailable':'未能启动 Google Chrome，请确认已安装并能正常打开 Chrome',
            'site_unavailable':'投稿网站暂时无法连接，请检查网络后重试。现有记录已保留',
            'window_closed':'投稿网站窗口已关闭，现有记录已保留',
            'sso_login_required':f'请先为这个 {provider} 账号保存密码，或点击“打开验证窗口”完成登录',
            'elsevier_login_incomplete':'Elsevier 登录未完成，请核对账号密码；如需验证码，可点击“打开验证窗口”',
            'elsevier_credentials_rejected':'Elsevier 提示账号或密码不正确，请在账号管理中修改后重试',
            'elsevier_action_required':'Elsevier 需要邮箱验证或确认期刊账号关联，请点击“打开验证窗口”处理',
            'elsevier_login_unavailable':'该投稿入口未提供 Elsevier 登录，请核对期刊入口与登录方式',
            'ieee_login_unavailable':'IEEE 登录页面未能载入，请点击“打开验证窗口”完成 IEEE 账号登录后重试',
            'orcid_login_incomplete':'ORCID 登录未完成，请核对账号密码；如需人工验证，可点击“打开验证窗口”',
            'orcid_authorization_required':'ORCID 需要确认授权或完成账号关联，请点击“打开验证窗口”处理',
            'orcid_login_unavailable':'该投稿入口未提供 ORCID 登录，请核对期刊入口与登录方式',
            'read_incomplete':'期刊页面读取未完成，现有记录已保留',
            'unrecognized_table':'期刊稿件列表格式需要适配，现有记录已保留',
            'unsupported_journal':'这个期刊的自动读取尚未接入'
        }
        code = outcome['code']
        raise PortalError(messages.get(code, '期刊页面读取未完成'), code)
    return outcome if open_site else outcome['rows']


def is_reject_resubmit(raw):
    value = ' '.join(raw.casefold().split())
    return value == '拒稿重投' or bool(re.search(
        r'\breject(?:ed)?\s*(?:and|&|/)\s*resubmit\b|'
        r'\breject(?:ed)?\s+with\s+(?:the\s+)?possibility\s+(?:for|of)\s+resubmission\b', value))


def normalize_status(raw, platform=''):
    value = raw.casefold()
    if platform == 'MDPI SuSy':
        if value.strip() == 'pending review':
            return 'editor'
        if value.strip() in ('pending decision', 'pending editor decision'):
            return 'decision'
        if any(term in value for term in ('author proofreading', 'english correction done',
                                           'pending conversion', 'pdf2xml')):
            return 'accepted'
    if value.strip() in ('in screening', 'screening'):
        return 'editor'
    if value.strip() in ('in revision', 'updates requested'):
        return 'revision'
    if value.strip() == 'submission':
        return 'submitted'
    if value.strip() == 'review':
        return 'review'
    if is_reject_resubmit(raw):
        return 'revision'
    if any(term in value for term in ('under review', 'awaiting reviewer scores', 'awaiting referee reports')):
        return 'review'
    if 'reject' in value or 'decline' in value:
        return 'rejected'
    # An invitation can be accepted while the manuscript is still under review.
    if 'accept' in value and re.search(r'\b(?:reviewers?|referees?|invitations?)\b', value):
        return 'review'
    if re.search(r'\b(?:awaiting|pending) (?:final )?acceptance\b', value):
        return 'decision'
    if re.search(r'\bnot (?:yet )?accepted\b', value):
        return 'unknown'
    if re.search(r'\baccept(?:ed|ance)?\b', value):
        return 'accepted'
    if 'withdraw' in value:
        return 'withdrawn'
    if 'revision' in value or 'revise' in value:
        return 'revision'
    if 'decision' in value or 'recommendation' in value:
        return 'decision'
    if 'awaiting' in value or 'editor' in value or 'assigned' in value:
        return 'editor'
    if 'submitted' in value:
        return 'submitted'
    return 'unknown'


def submission_date(value):
    from datetime import date
    import unicodedata
    if not value:
        return ''
    value = unicodedata.normalize('NFKC', value).strip()
    if value.casefold() in ('', '-', '--', 'n/a'):
        return ''
    # Portal dates may include a clock time, nonbreaking spaces or a month name.
    value = re.split(r'[T\s]+\d{1,2}:\d{2}', value, maxsplit=1)[0]
    value = re.sub(r'[年/月日.,\-]+', ' ', value).strip()
    parts = value.split()
    months = {}
    for index, name in enumerate(('january', 'february', 'march', 'april', 'may', 'june',
                                  'july', 'august', 'september', 'october', 'november', 'december'), 1):
        months[name] = months[name[:3]] = index
    months['sept'] = 9
    try:
        first, second, third = parts
        if len(first) == 4 and first.isdigit():
            year, month, day = int(first), int(second), int(third)
        elif second.casefold() in months:
            day, month, year = int(first), months[second.casefold()], int(third)
        elif first.casefold() in months:
            month, day, year = months[first.casefold()], int(second), int(third)
        else:
            first, second, year = int(first), int(second), int(third)
            # A numeric day/month order is usable only when it is unambiguous.
            if first > 12 or first == second:
                day, month = first, second
            elif second > 12:
                month, day = first, second
            else:
                raise ValueError('ambiguous date')
        if year < 1000:
            raise ValueError('year must have four digits')
        return date(year, month, day).isoformat()
    except (ValueError, KeyError):
        raise PortalError('网站日期格式暂未识别') from None
