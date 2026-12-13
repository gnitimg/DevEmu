import type {
  ApkMeta,
  AvdInfo,
  CameraMode,
  CrashRecord,
  DeviceDef,
  HarmonyComponent,
  HosAvd,
  HosImage,
  ProjectMeta,
  Settings,
  SdkInfo,
  SystemImage,
} from '../core/types.ts';

export type { CrashRecord, HarmonyComponent, CameraMode, HosAvd, HosImage };

export type Scope = { kind: 'project'; projectId: string } | { kind: 'shared' };
export type R<T> = { ok: true; data: T } | { ok: false; error: string };
export type EmuDevice = {
  serial: string;
  state: string;
  avdName?: string;
  /** 'shared' 或 'project:<id>'；同名虚拟机可存在于不同作用域，运行态必须按它匹配 */
  scopeKey?: string;
  /** 相机来源等启动期参数改动后，能否由本应用停掉再拉起 */
  restartable?: boolean;
  type?: 'android' | 'harmonyos';
};

export function scopeKeyOf(scope: Scope): string {
  return scope.kind === 'shared' ? 'shared' : `project:${scope.projectId}`;
}
export type SdkPkg = { pkg: string; version: string; desc: string };
export type HarmonyInfo = {
  sdkRoot: string;
  hdc: string;
  deveco?: string;
  emulator?: string;
  apiVersion?: string;
  components: HarmonyComponent[];
};

export function osFromImagePkg(pkg?: string): string {
  const m = pkg?.match(/android-([\d.]+)/);
  if (!m) return pkg ? 'Android' : '—';
  const api = parseFloat(m[1]);
  const map: Record<number, string> = {
    21: '5.0',
    22: '5.1',
    23: '6',
    24: '7',
    25: '7.1',
    26: '8',
    27: '8.1',
    28: '9',
    29: '10',
    30: '11',
    31: '12',
    32: '12L',
    33: '13',
    34: '14',
    35: '15',
    36: '16',
  };
  return map[api] ? `Android ${map[api]}` : `Android (API ${m[1]})`;
}

export function prettyModel(deviceName?: string): string {
  if (!deviceName) return '—';
  return deviceName
    .split(/[_-]/)
    .filter(Boolean)
    .map((w) =>
      w.length <= 2 && /^\d/.test(w)
        ? w.toUpperCase()
        : w[0]!.toUpperCase() + w.slice(1),
    )
    .join(' ');
}

/** 系统镜像标签中文化（google_apis 等原始 tag 对普通用户是门槛） */
export function tagLabel(tag: string): string {
  const map: Record<string, string> = {
    google_apis_playstore: '谷歌服务 · Play',
    google_apis: '谷歌服务',
    default: '标准版',
    aosp: 'AOSP',
    'android-desktop': '桌面',
    'google-tv': 'Google TV',
    'android-wear': '穿戴',
  };
  return map[tag] ?? tag;
}
export type OpResult = { ok: boolean; error?: string };
/** needsWipe：镜像已加密，扩容只能清空数据重建，需要再弹一次确认 */
export type SetHardwareReply =
  | { ok: true; data: OpResult }
  | { ok: false; error: string; needsWipe?: boolean };
export type HarmonyDownloadReply =
  | { started: true; desc: string }
  | { started: false; reason: 'busy' | 'window' };

interface RawApi {
  [channel: string]: (...args: unknown[]) => Promise<unknown>;
}

const raw = () => (window as unknown as { devemu: RawApi }).devemu;

async function call<T>(channel: string, ...args: unknown[]): Promise<R<T>> {
  // 每次调用时现取 bridge：preload 热重载会整体替换 window.devemu，模块级引用会失效
  try {
    return (await raw()[channel](...args)) as R<T>;
  } catch (e) {
    // 桥层失败（键名错配/主进程抛错）折叠为 R 失败：调用侧全部按 r.ok 分支处理，
    // 不因意外 reject 卡死 busy 标志或留下 unhandledrejection
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function onSdkProgress(cb: (line: string) => void): () => void {
  const fn = (
    window as unknown as {
      devemu: { onSdkProgress?: (cb: (line: string) => void) => () => void };
    }
  ).devemu.onSdkProgress;
  return fn ? fn(cb) : () => undefined;
}

export function onHosStartFailed(cb: (p: { name: string; error: string }) => void): () => void {
  const fn = (
    window as unknown as {
      devemu: { onHosStartFailed?: (cb: (p: { name: string; error: string }) => void) => () => void };
    }
  ).devemu.onHosStartFailed;
  return fn ? fn(cb) : () => undefined;
}

export function onCrashRecorded(cb: (record: CrashRecord) => void): () => void {
  const fn = (
    window as unknown as {
      devemu: { onCrashRecorded?: (cb: (record: CrashRecord) => void) => () => void };
    }
  ).devemu.onCrashRecorded;
  return fn ? fn(cb) : () => undefined;
}

export type DownloadItem = {
  pkg: string;
  desc: string;
  state: 'queued' | 'downloading' | 'done' | 'failed' | 'cancelled';
  percent: number;
  downloaded: number;
  total: number;
  speedBps: number;
  etaSec: number;
  phase?: 'prepare' | 'download' | 'unzip';
  startedAt: number;
  finishedAt?: number;
  error?: string;
  /** 解压落位的组件目录：卸载时删它；缺省表示无落位目录，只能删记录 */
  installDir?: string;
  /** 应用更新包等临时任务：完成/失败不弹通用 toast */
  ephemeral?: boolean;
};

export function onDownloadsChanged(
  cb: (snap: { active: DownloadItem[]; finished: DownloadItem[] }) => void,
): () => void {
  const api2 = (
    window as unknown as {
      devemu: {
        onDownloadsChanged?: (cb: (snap: unknown) => void) => () => void;
      };
    }
  ).devemu;
  return api2?.onDownloadsChanged
    ? api2.onDownloadsChanged((snap) =>
        cb(snap as { active: DownloadItem[]; finished: DownloadItem[] }),
      )
    : () => undefined;
}

/** 环境安装目标（设置页 SDK 分区三行） */
export type EnvKind = 'android' | 'harmonyos' | 'java';

export const ENV_LABELS: Record<EnvKind, string> = {
  android: 'Android SDK',
  harmonyos: 'HarmonyOS SDK',
  java: 'Java 运行环境',
};

export function onEnvChanged(cb: () => void): () => void {
  const api2 = (
    window as unknown as {
      devemu: { onEnvChanged?: (cb: (payload: unknown) => void) => () => void };
    }
  ).devemu;
  return api2?.onEnvChanged ? api2.onEnvChanged(() => cb()) : () => undefined;
}

export function onWinMaximized(cb: (maximized: boolean) => void): () => void {
  const fn = (
    window as unknown as {
      devemu: { onWinMaximized?: (cb: (m: boolean) => void) => () => void };
    }
  ).devemu.onWinMaximized;
  return fn ? fn(cb) : () => undefined;
}

export function onHuaweiChanged(cb: (loggedIn: boolean) => void): () => void {
  const fn = (
    window as unknown as {
      devemu: { onHuaweiChanged?: (cb: (p: unknown) => void) => () => void };
    }
  ).devemu.onHuaweiChanged;
  return fn
    ? fn((p) => cb((p as { loggedIn: boolean }).loggedIn))
    : () => undefined;
}

export type AutoInstallPayload = {
  avdName: string;
  results: { id: string; label: string; ok: boolean; error?: string }[];
};

export function onAutoInstall(
  cb: (payload: AutoInstallPayload) => void,
): () => void {
  const fn = (
    window as unknown as {
      devemu: { onAutoInstall?: (cb: (p: unknown) => void) => () => void };
    }
  ).devemu.onAutoInstall;
  return fn ? fn((p) => cb(p as AutoInstallPayload)) : () => undefined;
}

export type UpdateAvailablePayload = {
  latest: string;
  current: string;
  notes: string;
};
export type UpdateProgressPayload = { received: number; total: number };

export function onUpdateAvailable(
  cb: (p: UpdateAvailablePayload) => void,
): () => void {
  const fn = (
    window as unknown as {
      devemu: { onUpdateAvailable?: (cb: (p: unknown) => void) => () => void };
    }
  ).devemu.onUpdateAvailable;
  return fn ? fn((p) => cb(p as UpdateAvailablePayload)) : () => undefined;
}

export function onUpdateProgress(
  cb: (p: UpdateProgressPayload) => void,
): () => void {
  const fn = (
    window as unknown as {
      devemu: { onUpdateProgress?: (cb: (p: unknown) => void) => () => void };
    }
  ).devemu.onUpdateProgress;
  return fn ? fn((p) => cb(p as UpdateProgressPayload)) : () => undefined;
}

export function onUpdatePatch(
  cb: (p: { version: string }) => void,
): () => void {
  const fn = (
    window as unknown as {
      devemu: { onUpdatePatch?: (cb: (p: unknown) => void) => () => void };
    }
  ).devemu.onUpdatePatch;
  return fn ? fn((p) => cb(p as { version: string })) : () => undefined;
}

export function onUpdateDownloaded(
  cb: (p: { version: string }) => void,
): () => void {
  const fn = (
    window as unknown as {
      devemu: { onUpdateDownloaded?: (cb: (p: unknown) => void) => () => void };
    }
  ).devemu.onUpdateDownloaded;
  return fn ? fn((p) => cb(p as { version: string })) : () => undefined;
}

export function onUpdateError(
  cb: (p: { message: string }) => void,
): () => void {
  const fn = (
    window as unknown as {
      devemu: { onUpdateError?: (cb: (p: unknown) => void) => () => void };
    }
  ).devemu.onUpdateError;
  return fn ? fn((p) => cb(p as { message: string })) : () => undefined;
}

export type RouteId = 'direct' | 'proxy';
export type RouteProbe = {
  id: RouteId;
  name: string;
  ok: boolean;
  latencyMs: number;
  loss: number;
  speedBps: number;
};

export const api = {
  winMinimize: () => call<boolean>('winMinimize'),
  winToggleMaximize: () => call<boolean>('winToggleMaximize'),
  winClose: () => call<boolean>('winClose'),
  winIsMaximized: () => call<boolean>('winIsMaximized'),
  isFirstRun: () => call<boolean>('firstRun'),
  checkUpdate: () =>
    call<{
      latest: string;
      current: string;
      upToDate: boolean;
      patchForCurrent: boolean;
      url: string;
      notes: string;
      hasAsset: boolean;
    }>('checkUpdate'),
  updateDownload: () => call<boolean>('updateDownload'),
  updateCancel: () => call<boolean>('updateCancel'),
  updateInstall: () => call<boolean>('updateInstall'),
  envCheckDir: (kind: EnvKind, dir: string) =>
    call<{ found: boolean }>('envCheckDir', kind, dir),
  envInstall: (kind: EnvKind, dir: string) =>
    call<{ manual?: boolean; url?: string; label: string }>(
      'envInstall',
      kind,
      dir,
    ),
  envStatus: () =>
    call<{
      settings: Settings;
      sdk: SdkInfo | null;
      java: string | null;
      harmony: HarmonyInfo | null;
      version: string;
      images: SystemImage[];
    }>('envStatus'),
  saveSettings: (s: Settings) => call<Settings>('saveSettings', s),
  checkDataRoot: (dir: string) =>
    call<{
      nested: boolean;
      blocked: boolean;
      projects: { id: string; name: string }[];
    }>(
      'checkDataRoot',
      dir,
    ),
  probeRoutes: (system: 'android' | 'harmonyos') =>
    call<RouteProbe[]>('probeRoutes', system),
  harmonyTargets: () => call<string[]>('harmonyTargets'),
  harmonyUninstall: (dir: string) => call<boolean>('harmonyUninstall', dir),
  hosList: () => call<HosAvd[]>('hosList'),
  hosImages: () => call<HosImage[]>('hosImages'),
  hosScreenProfiles: (deviceType: string) => call<string[]>('hosScreenProfiles', deviceType),
  hosCreate: (o: {
    name: string;
    deviceType: string;
    osVersion: string;
    screenProfile?: string;
    memoryGb?: number;
    storageGb?: number;
    cpuCores?: number;
  }) => call<{ needLicense?: boolean }>('hosCreate', o),
  hosStart: (name: string) => call<{ needLicense?: boolean }>('hosStart', name),
  hosStop: (name: string) => call<boolean>('hosStop', name),
  hosDelete: (name: string) => call<boolean>('hosDelete', name),
  hosSetHardware: (name: string, hw: { ramMb?: number; cores?: number }) =>
    call<boolean>('hosSetHardware', name, hw),
  hosRename: (name: string, newName: string) =>
    call<boolean>('hosRename', name, newName),
  hosAcceptLicense: () => call<boolean>('hosAcceptLicense'),
  hosDownloadImage: (deviceType: string, osVersion: string) =>
    call<{ started: boolean; key: string; needLicense?: boolean }>(
      'hosDownloadImage',
      deviceType,
      osVersion,
    ),
  hosUninstallImage: (deviceType: string, osVersion: string) =>
    call<boolean>('hosUninstallImage', deviceType, osVersion),
  openUrl: (url: string) => call<boolean>('openUrl', url),
  huaweiState: () => call<{ loggedIn: boolean }>('huaweiState'),
  huaweiLogin: () => call<boolean>('huaweiLogin'),
  huaweiDownloadCenter: (dir?: string) =>
    call<HarmonyDownloadReply>('huaweiDownloadCenter', dir),
  sdkInstalled: () => call<SdkPkg[]>('sdkInstalled'),
  sdkAvailable: () => call<SdkPkg[]>('sdkAvailable'),
  sdkInstall: (pkg: string) => call<boolean>('sdkInstall', pkg),
  sdkUninstall: (pkg: string) => call<boolean>('sdkUninstall', pkg),
  downloadsList: () =>
    call<{ active: DownloadItem[]; finished: DownloadItem[] }>('downloadsList'),
  downloadsCancel: (pkg: string) => call<boolean>('downloadsCancel', pkg),
  downloadsRemove: (pkg: string, startedAt: number) =>
    call<{ uninstalled: boolean }>('downloadsRemove', pkg, startedAt),
  listProjects: () => call<ProjectMeta[]>('listProjects'),
  createProject: (name: string, note?: string) =>
    call<ProjectMeta>('createProject', name, note),
  updateProject: (id: string, patch: { name?: string; note?: string }) =>
    call<ProjectMeta | null>('updateProject', id, patch),
  deleteProject: (id: string) => call<boolean>('deleteProject', id),
  listAvds: (scope: Scope) => call<AvdInfo[]>('listAvds', scope),
  createAvd: (
    scope: Scope,
    name: string,
    imagePkg: string,
    deviceDefId: string,
    hw?: { ramMb?: number; cores?: number; storageGb?: number },
  ) => call<OpResult>('createAvd', scope, name, imagePkg, deviceDefId, hw),
  deleteAvd: (scope: Scope, name: string) =>
    call<OpResult>('deleteAvd', scope, name),
  avdHardware: (scope: Scope, name: string) =>
    call<{ ramMb?: number; cores?: number; storageGb?: number } | null>(
      'avdHardware',
      scope,
      name,
    ),
  setAvdHardware: async (
    scope: Scope,
    name: string,
    hw: { ramMb?: number; cores?: number; storageGb?: number },
    opts?: { wipeData?: boolean },
  ) =>
    (await call<OpResult>('setAvdHardware', scope, name, hw, opts)) as SetHardwareReply,
  renameAvd: (scope: Scope, oldName: string, newName: string) =>
    call<OpResult>('renameAvd', scope, oldName, newName),
  deviceDefs: () =>
    call<{ ok: boolean; defs?: DeviceDef[]; error?: string }>('deviceDefs'),
  cameraWebcams: () => call<{ id: string; label: string }[]>('cameraWebcams'),
  launchEmu: (scope: Scope, avdName: string) =>
    call<{ avdName: string; port: number; serial: string }>(
      'launchEmu',
      scope,
      avdName,
    ),
  stopEmu: (scope: Scope, avdName: string) =>
    call<boolean>('stopEmu', scope, avdName),
  restartRunningEmus: () =>
    call<{ avdName: string; ok: boolean; error?: string }[]>(
      'restartRunningEmus',
    ),
  listEmulators: () => call<EmuDevice[]>('listEmulators'),
  openApkDialog: () => call<string | null>('openApkDialog'),
  openDirDialog: (title?: string) =>
    call<string | null>('openDirDialog', title),
  openZipDialog: () => call<string | null>('openZipDialog'),
  harmonyImportZip: (zipPath: string, dir: string) =>
    call<{ hdc: string }>('harmonyImportZip', zipPath, dir),
  importApk: (scope: Scope, filePath: string) =>
    call<ApkMeta>('importApk', scope, filePath),
  listApps: (scope: Scope) => call<ApkMeta[]>('listApps', scope),
  removeApk: (scope: Scope, id: string) =>
    call<boolean>('removeApk', scope, id),
  install: (scope: Scope, apkId: string, serial: string) =>
    call<OpResult>('install', scope, apkId, serial),
  launch: (scope: Scope, apkId: string, serial: string) =>
    call<OpResult>('launch', scope, apkId, serial),
  screenshot: (serial: string) => call<string>('screenshot', serial),
  logcat: (serial: string) => call<string>('logcat', serial),
  clearData: (scope: Scope, apkId: string, serial: string) =>
    call<boolean>('clearData', scope, apkId, serial),
  uninstall: (scope: Scope, apkId: string, serial: string) =>
    call<boolean>('uninstall', scope, apkId, serial),
  listCrashes: (scope: Scope) => call<CrashRecord[]>('listCrashes', scope),
  readCrash: (scope: Scope, id: string) => call<string>('readCrash', scope, id),
  captureToggle: (serial: string) => call<CaptureReply>('captureToggle', serial),
  captureStatus: (serial: string) => call<CaptureState>('captureStatus', serial),
  notify: (msg: string, kind?: 'err' | 'ok') => call<boolean>('notify', msg, kind),
  avdPrefs: (scope: Scope, name: string) => call<AvdPrefs>('avdPrefs', scope, name),
  setAvdPrefs: (scope: Scope, name: string, patch: { captureFrame?: boolean }) =>
    call<OpResult>('setAvdPrefs', scope, name, patch),
  agentStatus: () => call<AgentStatus>('agentStatus'),
  agentApply: (enabled: boolean, port?: number) =>
    call<AgentStatus>('agentApply', { enabled, port }),
  agentRegenerateToken: () => call<AgentStatus>('agentRegenerateToken'),
  storageInfo: () => call<StorageInfo>('storageInfo'),
  storageReveal: (path: string) => call<boolean>('storageReveal', path),
  storageClearLogs: () => call<number>('storageClearLogs'),
  storageClearAvds: () => call<number>('storageClearAvds'),
  storageReset: () => call<boolean>('storageReset'),
  migrateProbe: (dir: string) =>
    call<{ target: string; exists: boolean; empty: boolean }>(
      'storageMigrateProbe',
      dir,
    ),
  storageMigrateData: (target: string, mode: 'wipe' | 'merge') =>
    call<boolean>('storageMigrateData', target, mode),
  restartApp: () => call<boolean>('restartApp'),
};

export function onMigrateProgress(
  cb: (p: { bytes: number; total: number }) => void,
): () => void {
  const fn = (
    window as unknown as {
      devemu: { onMigrateProgress?: (cb: (p: unknown) => void) => () => void };
    }
  ).devemu.onMigrateProgress;
  return fn
    ? fn((p) => cb(p as { bytes: number; total: number }))
    : () => undefined;
}

/** 设置页存储分区：常用文件位置 + 虚拟机数量 */
export type StorageItem = {
  id: string;
  label: string;
  path: string;
};
export type StorageInfo = { items: StorageItem[]; avdCount: number };

/** 录屏状态与结果（与主进程 captureSession 同形） */
export type CaptureState = { serial: string; recording: boolean; since?: number; file?: string };
export type CaptureResult = {
  file: string;
  bytes: number;
  durationMs: number;
  frames: number;
  warning?: string;
};
/** 录屏开关的应答：开录成功回报文件，停录成功带结果；失败给原因 */
export type CaptureReply =
  | { ok: true; recording: boolean; file?: string; result?: CaptureResult }
  | { ok: false; error: string };
export type CaptureSavedInfo = { file: string; warning?: string; endedByDevice: boolean };

/** 虚拟机自己的偏好：frameAvailable 为 false 的机型没有皮肤，贴不了边框 */
export type AvdPrefs = { captureFrame: boolean; frameAvailable: boolean };

export function onCaptureState(cb: (state: CaptureState) => void): () => void {
  const fn = (
    window as unknown as {
      devemu: { onCaptureState?: (cb: (state: unknown) => void) => () => void };
    }
  ).devemu.onCaptureState;
  return fn ? fn((state) => cb(state as CaptureState)) : () => undefined;
}

export function onCaptureSaved(cb: (info: CaptureSavedInfo) => void): () => void {
  const fn = (
    window as unknown as {
      devemu: { onCaptureSaved?: (cb: (info: unknown) => void) => () => void };
    }
  ).devemu.onCaptureSaved;
  return fn ? fn((info) => cb(info as CaptureSavedInfo)) : () => undefined;
}

export function onToast(cb: (info: { msg: string; kind: 'err' | 'ok' }) => void): () => void {
  const fn = (
    window as unknown as {
      devemu: { onToast?: (cb: (info: unknown) => void) => () => void };
    }
  ).devemu.onToast;
  return fn ? fn((info) => cb(info as { msg: string; kind: 'err' | 'ok' })) : () => undefined;
}

/** Agent 控制桥状态（设置页 Agent 接入分区） */
export type AgentStatus = {
  enabled: boolean;
  running: boolean;
  port: number;
  token: string;
  scriptPath: string;
  snippet: string;
  startError?: string;
};
