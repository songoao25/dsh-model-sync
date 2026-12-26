window.__ModuleLoader__.load({ id: "@songoao25/dsh-model-sync", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
'use strict';
// @songoao25/dsh-model-sync — client configuration page.
// Registered through the keyed `plugins.bundle.config` slot. This page is a
// read-only status / refresh / update card: sync parameters stay in the profile
// YAML (`model-sync` row) and are never edited here.
const React = require('react');
const h = React.createElement;

const RPC_BASE = '/_dsh/dsh-model-sync';
const NS = 'model-sync';

const zh = {
  'title': '模型列表同步',
  'subtitle': '查看同步结果、立即刷新，以及查看更新来源与版本状态。同步参数仍由 profile YAML 的 model-sync 行管理。',
  'loading': '正在读取状态…',
  'retry': '重试',
  'hostOutdated': '当前 DSH 版本还不提供这个页面所需的接口；请更新 DSH，或到 Plugins 页查看插件状态。',
  'rpcError': '读取状态失败：{message}',
  'rpcErrorGeneric': '读取状态失败。',
  'on': '开',
  'off': '关',
  'sync.title': '同步状态',
  'sync.desc': '启动后约 2 秒同步一次，之后按间隔刷新；失败路由按退避时间重试。',
  'sync.never': '尚未同步',
  'sync.noRoutes': '还没有可同步的路由',
  'sync.ok': '同步正常：{ok} 个路由已刷新，{skipped} 个跳过（共 {total} 个）',
  'sync.partial': '{failed} 个路由失败（共 {total} 个）；失败的保持旧模型表',
  'sync.lastError': '上次同步失败：{error}',
  'sync.lastAt': '上次同步：{time}',
  'sync.counts': '共 {total} 个路由 · 成功 {ok} · 跳过 {skipped} · 失败 {failed}',
  'sync.refresh': '立即刷新',
  'sync.refreshing': '正在刷新…',
  'sync.configTitle': '当前参数（只读）',
  'sync.configNote': '以下参数来自 profile YAML 的 model-sync 行；要修改请到 Plugins 页或 profile patch，这里不提供编辑。',
  'config.interval': '刷新间隔',
  'config.intervalValue': '每 {hours} 小时（0 = 仅启动同步）',
  'config.timeout': '单请求超时',
  'config.timeoutValue': '{ms} ms',
  'config.retry': '失败重试',
  'config.retryValue': '首次 {minutes} 分钟（指数退避）',
  'config.routes': '指定路由',
  'config.allRoutes': '全部已配置路由',
  'config.skipRoutes': '跳过路由',
  'config.none': '无',
  'config.customRows': '多协议独立行',
  'config.modelsDev': 'models.dev 目录兜底',
  'update.title': '版本与更新',
  'update.desc': '自动更新按安装来源选引擎：registry 等宿主可管理的安装走 DSH 官方更新；其余安装走本插件自更新兜底，并受安装来源闸门约束。',
  'update.disabled': '更新已停用（开发副本，或设置了 DSH_MODEL_SYNC_SELF_UPDATE=off）。',
  'update.checking': '正在检查更新…',
  'update.installing': '正在安装到 {version}…',
  'update.restartUpdate': '新版本 {version} 已写入磁盘，重启 DSH 后生效。',
  'update.restartRollback': '已回滚到 {version}，重启 DSH 后生效。',
  'update.restartDowngrade': '磁盘版本 {disk} 比运行中版本 {running} 旧；重启 DSH 后会使用磁盘上的版本。',
  'update.failed': '上次更新失败：{reason}',
  'update.available': '有新版 {version} 可用（当前运行 {running}）。',
  'update.upToDate': '已是最新版本。',
  'update.neverChecked': '尚未检查更新。',
  'update.running': '运行中 {version}',
  'update.disk': '磁盘 {version}',
  'update.latest': '最新 {version}',
  'update.latestUnknown': '最新版本未知',
  'update.lastCheck': '上次检查：{time}',
  'update.check': '检查更新',
  'update.checkingButton': '正在检查…',
  'update.install': '安装更新到 {version}',
  'update.installingButton': '正在安装…',
  'update.confirm': '确定安装更新到 {version}？',
  'update.engineLabel': '更新方式：{value}',
  'engine.hostAuto': '自动：DSH 官方更新（由本插件定时调度）',
  'engine.hostGit': 'DSH 管理的 Git 安装（不自动列版本）',
  'engine.selfAuto': '自动：本插件自更新兜底（受安装来源闸门约束）',
  'engine.officialManual': '仅官方手动：本插件不会自动检查或安装',
  'engine.disabled': '更新已停用',
  'engine.none': '当前安装形态不支持自动更新',
  'source.title': '更新来源',
  'source.self': '自动更新（推荐）',
  'source.official': '仅官方手动',
  'source.selfHostDesc': '默认：本插件定时调度，宿主可管理的 registry 安装交给 DSH 官方 updateBundle 落盘，profile/lockfile 保持一致。',
  'source.selfFallbackDesc': '当前安装不由 DSH 官方管理：自动模式走本插件自更新兜底；被包管理器钉死的来源会被闸门跳过。',
  'source.officialDesc': '已切到官方手动：本插件不再自动检查或安装；可在下方检查更新并手动安装，或到 DSH Plugins 页更新。',
  'source.unavailable': '当前安装不由 DSH 官方管理，不能选择官方手动。',
  'auto.title': '自动方式',
  'auto.on': '自动检查并安装',
  'auto.off': '仅检查，手动安装',
  'auto.onDesc': '到点自动检查并安装；registry 安装由 DSH 官方更新完成。',
  'auto.offDesc': '定时只检查有没有新版，安装由你点「安装更新」触发。',
  'owner.title': '安装来源',
  'owner.blocked': '当前 profile spec 由包管理器钉死（{reason}：{spec}），自更新闸门会跳过写盘；请通过 DSH Plugins 页或包管理器更新。',
  'owner.unmanaged': '没有找到声明本包的 profile manifest：按非托管副本处理，自更新可用。',
  'owner.range': 'profile spec 为范围/latest：自更新与包管理器不冲突，可作兜底。',
  'skip.owner': '安装来源由包管理器钉死（{reason}：{spec}），自更新未写盘；请用包管理器或 DSH 更新。',
  'skip.managed': '当前安装由包管理器管理，自更新已跳过。',
  'skip.held': '该版本被回滚暂缓；自动流程不会再安装它。',
  'skip.git': 'Git 安装无法列出兼容版本；请通过 DSH Plugins 页或包管理器更新。',
  'skip.busy': '另一个更新操作正在进行中，请稍候。',
  'skip.transient': '暂时读不到 DSH 插件清单；稍后会自动重试，不会贸然改包文件。',
  'skip.noSource': '当前安装形态没有可用的更新来源。',
  'skip.unknown': '已跳过本次更新。',
  'notice.refreshed': '刷新完成（{total} 个路由）。',
  'notice.refreshBusy': '同步正在进行中，请稍候。',
  'notice.refreshFailed': '刷新完成，但有问题：{error}',
  'notice.installed': '已安装 {version}。',
  'notice.installedRestart': '已安装 {version}，请重启 DSH 生效。',
  'notice.failed': '更新失败：{reason}',
  'notice.skipped': '未更新：{reason}',
  'notice.checked.available': '发现新版 {version}。',
  'notice.checked.upToDate': '已是最新版本。',
  'notice.available': '发现新版 {version}。',
  'notice.upToDate': '已是最新版本。',
  'notice.sourceSet': '更新来源已保存。',
  'notice.sourceRejected': '无法切到官方手动：{reason}',
  'notice.autoOn': '已开启自动检查并安装。',
  'notice.autoOff': '已切换为仅检查，手动安装。',
  'err.checkFailed': '检查更新失败',
  'err.downloadFailed': '下载失败',
  'err.integrityMismatch': '完整性校验不符',
  'err.tooLarge': '更新包过大',
  'err.payloadMismatch': '更新包内容与此包不匹配',
  'err.payloadUnsafe': '更新包包含不安全的路径或文件',
  'err.incompleteDownload': '下载内容不完整',
  'err.dependenciesChanged': '新版本改了运行时依赖，需要重装',
  'err.incompatible': '新版本与当前运行环境不兼容',
  'err.unknown': '未知错误',
  'time.justNow': '刚刚',
  'time.minutesAgo': '{n} 分钟前',
  'time.hoursAgo': '{n} 小时前',
  'time.daysAgo': '{n} 天前',
};

const en = {
  'title': 'Model list sync',
  'subtitle': 'Check sync results, refresh now, and inspect the update source and version state. Sync parameters still come from the model-sync row in the profile YAML.',
  'loading': 'Loading status…',
  'retry': 'Retry',
  'hostOutdated': 'This DSH version does not expose the endpoints this page needs. Update DSH, or check plugin status on the Plugins page.',
  'rpcError': 'Could not load status: {message}',
  'rpcErrorGeneric': 'Could not load status.',
  'on': 'On',
  'off': 'Off',
  'sync.title': 'Sync status',
  'sync.desc': 'Syncs about 2 s after load and then on schedule; failed routes retry with backoff.',
  'sync.never': 'Not synced yet',
  'sync.noRoutes': 'No routes to sync yet',
  'sync.ok': 'Sync healthy: {ok} routes refreshed, {skipped} skipped ({total} total)',
  'sync.partial': '{failed} of {total} routes failed; failed routes keep their previous model table',
  'sync.lastError': 'Last sync failed: {error}',
  'sync.lastAt': 'Last sync: {time}',
  'sync.counts': '{total} routes · {ok} ok · {skipped} skipped · {failed} failed',
  'sync.refresh': 'Refresh now',
  'sync.refreshing': 'Refreshing…',
  'sync.configTitle': 'Current parameters (read-only)',
  'sync.configNote': 'These values come from the model-sync row in your profile YAML. Edit them on the Plugins page or in your profile patch; this page is read-only.',
  'config.interval': 'Interval',
  'config.intervalValue': 'Every {hours} h (0 = startup only)',
  'config.timeout': 'Request timeout',
  'config.timeoutValue': '{ms} ms',
  'config.retry': 'Failure retry',
  'config.retryValue': 'starts at {minutes} min (exponential backoff)',
  'config.routes': 'Selected routes',
  'config.allRoutes': 'All configured routes',
  'config.skipRoutes': 'Skipped routes',
  'config.none': 'None',
  'config.customRows': 'Per-protocol rows',
  'config.modelsDev': 'models.dev catalog fallback',
  'update.title': 'Version & updates',
  'update.desc': 'The engine is chosen by install ownership: host-managed registry installs use DSH official updates; other installs fall back to this plugin\'s self-updater behind the install-owner gate.',
  'update.disabled': 'Updates are disabled (development checkout, or DSH_MODEL_SYNC_SELF_UPDATE=off).',
  'update.checking': 'Checking for updates…',
  'update.installing': 'Installing {version}…',
  'update.restartUpdate': 'Version {version} is on disk; restart DSH to activate it.',
  'update.restartRollback': 'Rolled back to {version}; restart DSH to activate it.',
  'update.restartDowngrade': 'Disk version {disk} is older than running {running}; the next DSH restart will use the disk version.',
  'update.failed': 'Last update failed: {reason}',
  'update.available': 'Version {version} is available (running {running}).',
  'update.upToDate': 'Up to date.',
  'update.neverChecked': 'Updates not checked yet.',
  'update.running': 'Running {version}',
  'update.disk': 'Disk {version}',
  'update.latest': 'Latest {version}',
  'update.latestUnknown': 'Latest version unknown',
  'update.lastCheck': 'Last check: {time}',
  'update.check': 'Check for updates',
  'update.checkingButton': 'Checking…',
  'update.install': 'Install {version}',
  'update.installingButton': 'Installing…',
  'update.confirm': 'Install version {version} now?',
  'update.engineLabel': 'Update mode: {value}',
  'engine.hostAuto': 'Auto: DSH official update (scheduled by this plugin)',
  'engine.hostGit': 'DSH-managed Git install (versions are not listed automatically)',
  'engine.selfAuto': 'Auto: this plugin\'s self-updater fallback (subject to the install-owner gate)',
  'engine.officialManual': 'Official manual only: this plugin will not check or install automatically',
  'engine.disabled': 'Updates disabled',
  'engine.none': 'No automatic update path for this install',
  'source.title': 'Update source',
  'source.self': 'Auto update (recommended)',
  'source.official': 'Official manual only',
  'source.selfHostDesc': 'Default: this plugin schedules updates; host-managed registry installs are written by DSH\'s official updateBundle so profile and lockfile stay consistent.',
  'source.selfFallbackDesc': 'DSH cannot manage this install: auto mode uses this plugin\'s self-updater fallback; sources pinned by the package manager are skipped by the gate.',
  'source.officialDesc': 'Official manual mode: this plugin stops automatic checks and installs. Check and install below, or update from the DSH Plugins page.',
  'source.unavailable': 'DSH does not manage this install, so official manual mode is unavailable.',
  'auto.title': 'Automatic mode',
  'auto.on': 'Check and install',
  'auto.off': 'Check only, install manually',
  'auto.onDesc': 'Checks and installs on schedule; registry installs are applied by DSH official updates.',
  'auto.offDesc': 'Scheduled checks only report newer versions; click Install update to apply one.',
  'owner.title': 'Install owner',
  'owner.blocked': 'The profile spec is pinned by the package manager ({reason}: {spec}); the self-update gate will not write package files. Update through the DSH Plugins page or the package manager.',
  'owner.unmanaged': 'No declaring profile manifest was found: this is treated as an unmanaged copy and self-update is allowed.',
  'owner.range': 'The profile spec is a range/latest: self-update does not fight the package manager and is available as a fallback.',
  'skip.owner': 'The install source is pinned by the package manager ({reason}: {spec}); the self-updater did not write package files. Use the package manager or DSH to update.',
  'skip.managed': 'This install is owned by the package manager; self-update was skipped.',
  'skip.held': 'This version is held after a rollback; automatic updates will not reinstall it.',
  'skip.git': 'A Git install cannot list compatible versions here; update through the DSH Plugins page or the package manager.',
  'skip.busy': 'Another update action is already running. Try again shortly.',
  'skip.transient': 'The DSH plugin inventory is temporarily unavailable; this will retry later instead of risking package writes.',
  'skip.noSource': 'No update source is available for this install.',
  'skip.unknown': 'This update was skipped.',
  'notice.refreshed': 'Refresh finished ({total} routes).',
  'notice.refreshBusy': 'A sync is already running. Try again shortly.',
  'notice.refreshFailed': 'Refresh finished with problems: {error}',
  'notice.installed': 'Installed {version}.',
  'notice.installedRestart': 'Installed {version}. Restart DSH to activate it.',
  'notice.failed': 'Update failed: {reason}',
  'notice.skipped': 'Not updated: {reason}',
  'notice.checked.available': 'Version {version} is available.',
  'notice.checked.upToDate': 'Already up to date.',
  'notice.available': 'Version {version} is available.',
  'notice.upToDate': 'Already up to date.',
  'notice.sourceSet': 'Update source saved.',
  'notice.sourceRejected': 'Could not switch to official manual mode: {reason}',
  'notice.autoOn': 'Automatic check and install enabled.',
  'notice.autoOff': 'Switched to check-only; install manually.',
  'err.checkFailed': 'Update check failed',
  'err.downloadFailed': 'Download failed',
  'err.integrityMismatch': 'Integrity mismatch',
  'err.tooLarge': 'Update payload is too large',
  'err.payloadMismatch': 'Update payload does not match this package',
  'err.payloadUnsafe': 'Update payload contains an unsafe path or file',
  'err.incompleteDownload': 'Download was incomplete',
  'err.dependenciesChanged': 'The new release changes runtime dependencies and must be reinstalled',
  'err.incompatible': 'The new release is incompatible with this runtime',
  'err.unknown': 'Unknown error',
  'time.justNow': 'just now',
  'time.minutesAgo': '{n} min ago',
  'time.hoursAgo': '{n} h ago',
  'time.daysAgo': '{n} d ago',
};

const ERROR_KEYS = {
  'check-failed': 'err.checkFailed',
  'download-failed': 'err.downloadFailed',
  'integrity-mismatch': 'err.integrityMismatch',
  'too-large': 'err.tooLarge',
  'payload-mismatch': 'err.payloadMismatch',
  'payload-unsafe': 'err.payloadUnsafe',
  'incomplete-download': 'err.incompleteDownload',
  'dependencies-changed': 'err.dependenciesChanged',
  'incompatible': 'err.incompatible',
  'unknown': 'err.unknown',
};

const ENGINE_KEYS = {
  'host-auto': 'engine.hostAuto',
  'host-git': 'engine.hostGit',
  'self-auto': 'engine.selfAuto',
  'official-manual': 'engine.officialManual',
  'disabled': 'engine.disabled',
  'none': 'engine.none',
};

let activeTranslate = function (key) { return zh[key] || key; };

function fill(value, values) {
  if (!values) return String(value);
  return String(value).replace(/\{(\w+)\}/g, function (match, name) {
    return values[name] === undefined || values[name] === null ? match : String(values[name]);
  });
}

function relativeTime(stamp, t) {
  if (typeof stamp !== 'number' || !isFinite(stamp) || stamp <= 0) return null;
  const diff = Math.max(0, Date.now() - stamp);
  if (diff < 60000) return t('time.justNow');
  const minutes = Math.floor(diff / 60000);
  if (minutes < 60) return fill(t('time.minutesAgo'), { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return fill(t('time.hoursAgo'), { n: hours });
  return fill(t('time.daysAgo'), { n: Math.floor(hours / 24) });
}

function errorDescription(kind, raw, update, t) {
  if (raw && ERROR_KEYS[raw]) return t(ERROR_KEYS[raw]);
  if (kind && ERROR_KEYS[kind]) return t(ERROR_KEYS[kind]);
  if (update && update.hostUpdate && update.hostUpdate.error) return String(update.hostUpdate.error);
  return raw ? String(raw) : t('err.unknown');
}

function skippedDescription(reason, update, t) {
  if (reason === 'managed-by-package-manager') {
    const owner = update && update.installOwner;
    if (reason && owner && owner.selfUpdateAllowed === false) return fill(t('skip.owner'), { reason: owner.reason || '', spec: owner.spec || '' });
    return t('skip.managed');
  }
  if (reason === 'held') return t('skip.held');
  if (reason === 'git-version-listing-unsupported') return t('skip.git');
  if (reason === 'busy') return t('skip.busy');
  if (reason === 'disabled') return t('update.disabled');
  if (reason === 'host-probe-transient' || reason === 'host-inventory-failed' || reason === 'bundle-not-listed' || reason === 'host-probe-timeout' || reason === 'host-probe-failed') return t('skip.transient');
  if (reason === 'host-update-unavailable' || reason === 'no-update-source' || reason === 'not-installed') return t('skip.noSource');
  if (reason === 'official-unavailable' || reason === 'host-cannot-update' || reason === 'local-install' || reason === 'official-bundle') return t('source.unavailable');
  return reason ? String(reason) : t('skip.unknown');
}

function actionNotice(action, update, t) {
  if (!action) return null;
  if (action.kind === 'installed') {
    const version = action.version || (update && update.diskVersion) || '';
    return fill(t(action.restartRequired ? 'notice.installedRestart' : 'notice.installed'), { version });
  }
  if (action.kind === 'failed') return fill(t('notice.failed'), { reason: errorDescription(null, action.reason, update, t) });
  if (action.kind === 'skipped') return fill(t('notice.skipped'), { reason: skippedDescription(action.reason, update, t) });
  if (action.kind === 'checked') return action.available ? fill(t('notice.available'), { version: action.latest || (update && update.latest) || '' }) : t('notice.upToDate');
  if (action.kind === 'source-set') return t('notice.sourceSet');
  if (action.kind === 'source-rejected') return fill(t('notice.sourceRejected'), { reason: skippedDescription(action.reason, update, t) });
  if (action.kind === 'auto-set') return action.enabled ? t('notice.autoOn') : t('notice.autoOff');
  return null;
}

function request(method, init) {
  return fetch(RPC_BASE + '/' + method, init).then(function (response) {
    return response.text().then(function (raw) {
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch (error) { /* non-JSON error body */ }
      if (!response.ok) throw new Error((body && body.error) || ('HTTP ' + response.status));
      return body;
    });
  });
}
function rpcGet(method) { return request(method, { method: 'GET', headers: { accept: 'application/json' } }); }
function rpcPost(method, args) {
  return request(method, { method: 'POST', headers: { 'Content-Type': 'application/json', accept: 'application/json' }, body: JSON.stringify(args || {}) });
}
function errorCopy(error, t) {
  const message = error && error.message ? String(error.message) : '';
  if (/unknown method|HTTP 404/i.test(message)) return t('hostOutdated');
  return message ? fill(t('rpcError'), { message }) : t('rpcErrorGeneric');
}

function ModelSyncSettings() {
  const t = activeTranslate;
  const [state, setState] = React.useState(null);
  const [error, setError] = React.useState(null);
  const [notice, setNotice] = React.useState(null);
  const [busy, setBusy] = React.useState(null);
  const mounted = React.useRef(true);
  function loadState() {
    return rpcGet('getState').then(function (res) {
      if (!mounted.current) return res;
      if (res && typeof res === 'object' && res.update) { setState(res); setError(null); }
      return res;
    }).catch(function (err) {
      if (mounted.current) setError(errorCopy(err, t));
      return null;
    });
  }
  React.useEffect(function () {
    mounted.current = true;
    loadState();
    let timer = null;
    if (typeof setInterval === 'function') timer = setInterval(function () { if (mounted.current) loadState(); }, 15000);
    return function () { mounted.current = false; if (timer !== null && typeof clearInterval === 'function') clearInterval(timer); };
  }, []);
  async function runAction(key, factory) {
    if (busy) return;
    setBusy(key); setError(null); setNotice(null);
    try {
      const res = await factory();
      if (!mounted.current) return;
      if (res && res.sync && res.update) setState(res);
      const action = res && res.update && res.update.action;
      if (action) setNotice(actionNotice(action, res.update, t));
    } catch (err) {
      if (mounted.current) setError(errorCopy(err, t));
    } finally {
      if (mounted.current) setBusy(null);
    }
  }
  function onRefresh() {
    return runAction('refresh', async function () {
      const res = await rpcPost('refreshSync');
      if (mounted.current) {
        if (res && res.sync && res.update) setState(res);
        const refresh = res && res.refresh;
        if (refresh && refresh.skipped) setNotice(t('notice.refreshBusy'));
        else if (refresh && refresh.ok === true) setNotice(fill(t('notice.refreshed'), { total: refresh.total || 0 }));
        else if (refresh) setNotice(fill(t('notice.refreshFailed'), { error: refresh.error || t('err.unknown') }));
      }
      return res;
    });
  }
  function onCheck() { return runAction('check', function () { return rpcPost('checkUpdate'); }); }
  function onSource(source) { return runAction('source', function () { return rpcPost('setUpdateSource', { source: source }); }); }
  function onAuto(enabled) { return runAction('auto', function () { return rpcPost('setUpdateAuto', { enabled: enabled === true }); }); }
  function onInstall() {
    const update = state && state.update ? state.update : null;
    if (!update || busy) return;
    const latest = update.latest || '';
    if (!latest) return;
    let ok = false;
    try { ok = typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(fill(t('update.confirm'), { version: latest })) : false; } catch (error) { ok = false; }
    if (!ok) return;
    return runAction('install', function () { return rpcPost('installUpdate', {}); });
  }
  if (!state) {
    return h('section', { className: 'dms-page', 'data-dms-surface': 'plugin' },
      h('div', { className: 'dms-card' },
        h('div', { className: 'dms-card-head' },
          h('div', null, h('h2', { className: 'dms-card-title' }, t('title')), h('p', { className: 'dms-card-desc' }, t('subtitle')))),
        error ? h('p', { className: 'dms-alert', role: 'alert' }, error) : h('p', { className: 'dms-note' }, t('loading')),
        error ? h('div', { className: 'dms-actions' }, h('button', { type: 'button', className: 'dms-btn', 'data-dms-action': 'retry', onClick: function () { setError(null); loadState(); } }, t('retry'))) : null));
  }
  const sync = state.sync || {};
  const update = state.update || {};
  const config = state.config || {};
  const busyRefresh = busy === 'refresh';
  let syncStatus;
  if (busyRefresh) syncStatus = t('sync.refreshing');
  else if (sync.lastError) syncStatus = fill(t('sync.lastError'), { error: sync.lastError });
  else if (!sync.updatedAt && !(sync.totalRoutes > 0)) syncStatus = t('sync.never');
  else if (sync.ok === false) syncStatus = fill(t('sync.partial'), { failed: sync.failedRoutes || 0, total: sync.totalRoutes || 0 });
  else if (!(sync.totalRoutes > 0)) syncStatus = t('sync.noRoutes');
  else syncStatus = fill(t('sync.ok'), { ok: sync.okRoutes || 0, skipped: sync.skippedRoutes || 0, total: sync.totalRoutes || 0 });
  const syncWhen = sync.updatedAt ? relativeTime(Date.parse(sync.updatedAt), t) || String(sync.updatedAt) : null;
  const syncFacts = [];
  if (syncWhen) syncFacts.push(fill(t('sync.lastAt'), { time: syncWhen }));
  if (sync.totalRoutes > 0) syncFacts.push(fill(t('sync.counts'), { total: sync.totalRoutes, ok: sync.okRoutes || 0, skipped: sync.skippedRoutes || 0, failed: sync.failedRoutes || 0 }));
  const syncErrors = Array.isArray(sync.errors) ? sync.errors.slice(0, 5) : [];
  const configItems = [
    [t('config.interval'), fill(t('config.intervalValue'), { hours: config.intervalHours === null || config.intervalHours === undefined ? '?' : config.intervalHours })],
    [t('config.timeout'), fill(t('config.timeoutValue'), { ms: config.timeoutMs === null || config.timeoutMs === undefined ? '?' : config.timeoutMs })],
    [t('config.retry'), fill(t('config.retryValue'), { minutes: config.retryMinutes === null || config.retryMinutes === undefined ? '?' : config.retryMinutes })],
    [t('config.routes'), Array.isArray(config.routes) && config.routes.length > 0 ? config.routes.join(', ') : t('config.allRoutes')],
    [t('config.skipRoutes'), Array.isArray(config.skipRoutes) && config.skipRoutes.length > 0 ? config.skipRoutes.join(', ') : t('config.none')],
    [t('config.customRows'), config.customRows === false ? t('off') : t('on')],
    [t('config.modelsDev'), config.modelsDev === false ? t('off') : t('on')],
  ];
  const disabled = update.disabled === true;
  const latest = typeof update.latest === 'string' && update.latest.length > 0 ? update.latest : null;
  const running = update.runningVersion || (state.package && state.package.version) || '';
  const disk = update.diskVersion || running;
  const restartKind = update.restartKind || null;
  const pendingRestart = update.pendingRestart === true;
  const source = update.updateSource === 'official' ? 'official' : 'self';
  const officialAvailable = update.officialAvailable === true;
  const owner = update.installOwner || {};
  const ownerBlocked = owner.selfUpdateAllowed === false;
  const available = update.available === true && latest !== null;
  const autoUpdate = update.autoUpdate !== false;
  const canInstall = !disabled && available && !pendingRestart && !ownerBlocked;
  const sourceDesc = source === 'official' ? t('source.officialDesc') : (officialAvailable ? t('source.selfHostDesc') : t('source.selfFallbackDesc'));
  const engineLabel = t(ENGINE_KEYS[update.effectiveEngine] || 'engine.none');
  let updateStatus;
  if (disabled) updateStatus = t('update.disabled');
  else if (busy === 'check') updateStatus = t('update.checking');
  else if (busy === 'install') updateStatus = fill(t('update.installing'), { version: latest || disk || '' });
  else if (restartKind === 'update') updateStatus = fill(t('update.restartUpdate'), { version: disk });
  else if (restartKind === 'rollback') updateStatus = fill(t('update.restartRollback'), { version: disk });
  else if (restartKind === 'downgrade') updateStatus = fill(t('update.restartDowngrade'), { disk: disk, running: running });
  else if (pendingRestart) updateStatus = fill(t('update.restartUpdate'), { version: disk });
  else if (update.lastError) updateStatus = fill(t('update.failed'), { reason: errorDescription(update.lastErrorKind, update.lastError, update, t) });
  else if (available) updateStatus = fill(t('update.available'), { version: latest, running: running });
  else if (update.lastCheckAt || update.hostUpdate) updateStatus = t('update.upToDate');
  else updateStatus = t('update.neverChecked');
  const updateFacts = [];
  if (running) updateFacts.push(fill(t('update.running'), { version: running }));
  if (disk && disk !== running) updateFacts.push(fill(t('update.disk'), { version: disk }));
  updateFacts.push(latest ? fill(t('update.latest'), { version: latest }) : t('update.latestUnknown'));
  const checkTime = relativeTime(update.lastCheckAt, t);
  if (checkTime) updateFacts.push(fill(t('update.lastCheck'), { time: checkTime }));
  updateFacts.push(fill(t('update.engineLabel'), { value: engineLabel }));
  let ownerNote = null;
  if (!disabled && owner && owner.owner === 'package-manager' && ownerBlocked) ownerNote = fill(t('owner.blocked'), { reason: owner.reason || '', spec: owner.spec || '' });
  else if (!disabled && owner && owner.owner === 'unknown') ownerNote = t('owner.unmanaged');
  else if (!disabled && owner && owner.owner === 'self' && source !== 'official') ownerNote = t('owner.range');
  const showErrorDetail = !disabled && update.lastError && update.hostUpdate && update.hostUpdate.error && update.hostUpdate.error !== update.lastError;
  const sourceButtons = h('div', { className: 'dms-seg', role: 'group', 'aria-label': t('source.title') }, [
    h('button', { key: 'self', type: 'button', className: 'dms-seg-btn', 'data-dms-source': 'self', 'aria-pressed': source === 'self', disabled: busy !== null, onClick: function () { if (source !== 'self') onSource('self'); } }, t('source.self')),
    h('button', { key: 'official', type: 'button', className: 'dms-seg-btn', 'data-dms-source': 'official', 'aria-pressed': source === 'official', disabled: busy !== null || !officialAvailable, title: officialAvailable ? undefined : t('source.unavailable'), onClick: function () { if (source !== 'official') onSource('official'); } }, t('source.official')),
  ]);
  const autoButtons = h('div', { className: 'dms-seg', role: 'group', 'aria-label': t('auto.title') }, [
    h('button', { key: 'auto', type: 'button', className: 'dms-seg-btn', 'data-dms-auto': 'on', 'aria-pressed': autoUpdate, disabled: busy !== null, onClick: function () { if (!autoUpdate) onAuto(true); } }, t('auto.on')),
    h('button', { key: 'manual', type: 'button', className: 'dms-seg-btn', 'data-dms-auto': 'off', 'aria-pressed': !autoUpdate, disabled: busy !== null, onClick: function () { if (autoUpdate) onAuto(false); } }, t('auto.off')),
  ]);
  return h('section', { className: 'dms-page', 'data-dms-surface': 'plugin' },
    error ? h('p', { className: 'dms-alert', role: 'alert' }, error) : null,
    notice ? h('p', { className: 'dms-notice', role: 'status' }, notice) : null,
    h('section', { className: 'dms-card', 'data-dms-sync-card': 'true' },
      h('div', { className: 'dms-card-head' },
        h('div', { className: 'dms-card-copy' },
          h('h2', { className: 'dms-card-title' }, t('sync.title')),
          h('p', { className: 'dms-card-desc' }, t('sync.desc'))),
        h('div', { className: 'dms-actions' },
          h('button', { type: 'button', className: 'dms-btn dms-btn-primary', 'data-dms-action': 'refresh', disabled: busy !== null, onClick: onRefresh }, busyRefresh ? t('sync.refreshing') : t('sync.refresh')))),
      h('p', { className: 'dms-status', 'data-dms-sync-status': sync.ok === false ? 'partial' : (sync.ok === true ? 'ok' : 'idle'), 'aria-live': 'polite' }, syncStatus),
      syncFacts.length > 0 ? h('p', { className: 'dms-facts' }, syncFacts.join(' · ')) : null,
      syncErrors.length > 0 ? h('ul', { className: 'dms-errors', 'data-dms-sync-errors': 'true' }, syncErrors.map(function (entry, index) {
        return h('li', { key: 'e' + index }, String(entry.routeKey || '') + '：' + String(entry.reason || ''));
      })) : null,
      h('div', { className: 'dms-config' },
        h('p', { className: 'dms-subhead' }, t('sync.configTitle')),
        h('p', { className: 'dms-note' }, t('sync.configNote')),
        h('dl', { className: 'dms-grid' }, configItems.map(function (item, index) {
          return h('div', { key: 'c' + index, className: 'dms-grid-item' }, h('dt', null, item[0]), h('dd', null, item[1]));
        })))),
    h('section', { className: 'dms-card', 'data-dms-update-card': disabled ? 'disabled' : 'ready' },
      h('div', { className: 'dms-card-head' },
        h('div', { className: 'dms-card-copy' },
          h('h2', { className: 'dms-card-title' }, t('update.title')),
          h('p', { className: 'dms-card-desc' }, t('update.desc'))),
        h('div', { className: 'dms-actions' },
          h('button', { type: 'button', className: 'dms-btn', 'data-dms-action': 'check', disabled: disabled || busy !== null, onClick: onCheck }, busy === 'check' ? t('update.checkingButton') : t('update.check')),
          canInstall ? h('button', { type: 'button', className: 'dms-btn dms-btn-primary', 'data-dms-action': 'install', disabled: busy !== null, onClick: onInstall }, busy === 'install' || busy === 'check' ? t('update.installingButton') : fill(t('update.install'), { version: latest })) : null)),
      h('p', { className: 'dms-status', 'data-dms-update-status': disabled ? 'disabled' : (available ? 'available' : (restartKind || (update.lastError ? 'failed' : 'idle'))), 'aria-live': 'polite' }, updateStatus),
      h('p', { className: 'dms-facts' }, updateFacts.join(' · ')),
      showErrorDetail ? h('p', { className: 'dms-note dms-error' }, update.hostUpdate.error) : null,
      ownerNote ? h('p', { className: 'dms-note', 'data-dms-owner': owner.owner || 'unknown' }, ownerNote) : null,
      disabled ? null : h('div', { className: 'dms-row' },
        h('div', { className: 'dms-row-copy' }, h('div', { className: 'dms-row-title' }, t('source.title')), h('div', { className: 'dms-row-desc' }, sourceDesc)),
        sourceButtons),
      disabled ? null : (source === 'self' ? h('div', { className: 'dms-row' },
        h('div', { className: 'dms-row-copy' }, h('div', { className: 'dms-row-title' }, t('auto.title')), h('div', { className: 'dms-row-desc' }, autoUpdate ? t('auto.onDesc') : t('auto.offDesc'))),
        autoButtons) : null)
    ));
}

const CSS = [
  '.dms-page{display:flex;flex-direction:column;gap:16px;width:100%;box-sizing:border-box;color:var(--dsw-alias-label-primary);font-size:14px;line-height:22px}',
  '.dms-card{border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l3,rgba(128,128,128,.25)));border-radius:var(--dsw-radius-xl,16px);padding:0 16px 16px;background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,transparent));box-sizing:border-box}',
  '.dms-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:16px 0 4px;flex-wrap:wrap}',
  '.dms-card-copy{min-width:0;flex:1 1 240px}',
  '.dms-card-title{margin:0;font-size:14px;font-weight:500;line-height:22px}',
  '.dms-card-desc{margin:4px 0 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}',
  '.dms-status{margin:12px 0 0;font-size:14px;font-weight:500;line-height:22px;overflow-wrap:anywhere}',
  '.dms-facts{margin:4px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.dms-note{margin:8px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}',
  '.dms-error{color:var(--dsw-alias-state-error-primary,#c0392b)}',
  '.dms-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
  '.dms-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;border:.5px solid transparent;border-radius:var(--dsw-radius-sm,8px);background:transparent;box-shadow:inset 0 0 0 var(--dsh-hairline-width,.5px) var(--dsh-button-outline-color,var(--dsw-alias-border-l3,rgba(128,128,128,.35)));color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;white-space:nowrap;cursor:pointer}',
  '.dms-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.1))}',
  '.dms-btn:focus-visible,.dms-seg-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#247bbf));outline-offset:2px}',
  '.dms-btn:disabled,.dms-seg-btn:disabled{opacity:.5;cursor:default}',
  '.dms-btn-primary{border-color:transparent;background:var(--dsw-alias-brand-primary,#247bbf);box-shadow:none;color:var(--dsw-alias-label-primary-foreground,#fff)}',
  '.dms-btn-primary:hover{background:var(--dsw-alias-brand-primary,#247bbf);filter:brightness(1.05)}',
  '.dms-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 0 0;margin-top:12px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(128,128,128,.18));flex-wrap:wrap}',
  '.dms-row-copy{min-width:0;flex:1 1 220px}',
  '.dms-row-title{font-size:13px;font-weight:500;line-height:20px}',
  '.dms-row-desc{margin-top:2px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
  '.dms-seg{display:inline-grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:2px;padding:3px;border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}',
  '.dms-seg-btn{height:26px;padding:0 10px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;white-space:nowrap;cursor:pointer}',
  '.dms-seg-btn[aria-pressed=true]{background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:var(--dsw-elevation-soft,0 1px 2px rgba(0,0,0,.08));color:var(--dsw-alias-label-primary)}',
  '.dms-config{margin-top:14px;padding-top:12px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(128,128,128,.18))}',
  '.dms-subhead{margin:0;font-size:13px;font-weight:500;line-height:20px}',
  '.dms-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px 16px;margin:10px 0 0}',
  '.dms-grid-item{margin:0;min-width:0}',
  '.dms-grid dt{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
  '.dms-grid dd{margin:2px 0 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
  '.dms-errors{margin:8px 0 0;padding:8px 10px 8px 24px;border-radius:var(--dsw-radius-md,10px);border:.5px solid var(--dsw-alias-state-error-primary,currentColor);color:var(--dsw-alias-state-error-primary,#c0392b);font-size:12px;line-height:18px;overflow-wrap:anywhere}',
  '.dms-alert{margin:0;padding:8px 10px;border-radius:var(--dsw-radius-md,10px);border:.5px solid currentColor;color:var(--dsw-alias-state-error-primary,#c0392b);font-size:12px;line-height:18px;overflow-wrap:anywhere}',
  '.dms-notice{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '@media (max-width:600px){.dms-card-head{gap:8px}.dms-actions{width:100%}}',
].join('');

function apply(ctx) {
  let locale = null;
  try { locale = ctx.locale || (typeof ctx.get === 'function' ? ctx.get('locale') : null); } catch (error) { locale = null; }
  try {
    if (locale && typeof locale.register === 'function') {
      ctx.effect(function () { return locale.register(NS, { zh: zh, en: en }); }, 'dsh-model-sync: locale');
    }
  } catch (error) { /* locale registration is optional */ }
  if (locale && typeof locale.bind === 'function') {
    try { activeTranslate = locale.bind(NS); } catch (error) { /* keep zh fallback */ }
  }
  try {
    if (typeof document !== 'undefined' && document.head) {
      ctx.effect(function () {
        const tag = document.createElement('style');
        tag.setAttribute('data-dsh-model-sync', 'style');
        tag.textContent = CSS;
        document.head.appendChild(tag);
        return function () { tag.remove(); };
      }, 'dsh-model-sync: styles');
    }
  } catch (error) { /* style injection is best-effort */ }
  const slots = ctx.slots || (typeof ctx.get === 'function' ? ctx.get('slots') : null);
  if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') return;
  slots.inject('plugins.bundle.config', function () {
    return slots.register({
      name: 'plugins.bundle.config',
      key: '@songoao25/dsh-model-sync',
      locale: NS,
      label: function () { return activeTranslate('title'); },
    }, ModelSyncSettings);
  });
}

module.exports = { inject: ['slots', 'locale'], apply: apply };

return module.exports;
} });
