import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import type { ChildProcess } from 'node:child_process';
import { canRestart, compatibleGpuMode, restartTargets } from './emulator.ts';
import type { RunningEmu } from './emulator.ts';

test('根据 SDK 公布的渲染模式兼容既有设置', () => {
  const modernHelp = [
    '    auto (default)       -> Auto-select the renderer.',
    '    host                 -> Use the host GPU.',
    '    software             -> Use the default software renderer.',
    '    swiftshader          -> Use SwiftShader for GLES and Vulkan.',
    '    swangle              -> Use ANGLE with SwiftShader.',
  ].join('\r\n');
  assert.equal(compatibleGpuMode('angle_indirect', modernHelp), 'swangle');
  assert.equal(compatibleGpuMode('swiftshader_indirect', modernHelp), 'swiftshader');
  assert.equal(compatibleGpuMode('host', modernHelp), 'host');
  assert.equal(
    compatibleGpuMode('angle_indirect', `    angle_indirect -> Use ANGLE.\n${modernHelp}`),
    'angle_indirect',
  );
  assert.equal(compatibleGpuMode('swiftshader_indirect', ''), 'swiftshader_indirect');
});

const source = fs.readFileSync(
  new URL('./emulator.ts', import.meta.url),
  'utf8',
);
const bootCallback = source.match(
  /void waitBooted[^]*?\.then\((async \(ok\) => \{[^]*?)\)\s*\.catch\(\(\) => undefined\);\s*resolve\(entry\)/,
)?.[1];
assert.ok(bootCallback, '启动就绪回调必须存在');

for (const state of ['current', 'exited', 'replaced'] as const) {
  test(`启动就绪回调只为原实例恢复装饰：${state}`, async () => {
    const entry = { avdName: 'TestDevice', serial: 'emulator-5554', startedAt: Date.now() };
    const running = new Map();
    if (state === 'current') running.set('TestDevice@shared', entry);
    if (state === 'replaced') running.set('TestDevice@shared', { ...entry });
    const calls: string[] = [];
    const logs: string[] = [];
    const callback = vm.runInNewContext(`(${bootCallback})`, {
      running,
      entry,
      avdName: 'TestDevice',
      sKey: 'shared',
      dataRoot: 'test-data',
      process: { platform: 'linux' },
      sdk: { adb: 'test-adb' },
      scope: { kind: 'shared' },
      config: { 'hw.device.name': 'pixel_9_pro' },
      appendLog: (_root: string, line: string) => logs.push(line),
      // 设备内名称与 DevEmu/窗口标题统一，必须先于自动安装生效
      setGuestDeviceName: async () => {
        calls.push('deviceName');
      },
      autoInstallAfterBoot: () => calls.push('install'),
      restoreDeviceDecorations: async () => {
        calls.push('decorations');
      },
      applyPortalProbes: async () => {
        calls.push('portal');
      },
      preferCellularNetwork: async () => {
        calls.push('cellular');
      },
    }) as (ok: boolean) => Promise<void>;
    await callback(false);
    assert.deepEqual(calls, []);
    await callback(true);
    assert.deepEqual(
      calls,
      state === 'current'
        ? ['deviceName', 'install', 'decorations', 'portal', 'cellular']
        : [],
    );
    if (state === 'current') {
      assert.match(logs[0] ?? '', /启动超时/);
      assert.match(logs[1] ?? '', /已就绪/);
    } else {
      assert.deepEqual(logs, []);
    }
  });
}

test('可重启判定：在册实例有 child 句柄，不依赖 adb 在线', () => {
  assert.equal(
    canRestart({
      owned: true,
      adbOnline: false,
      avdName: 'Pixel',
      scopeKey: 'shared',
    }),
    true,
  );
});

test('可重启判定：非在册实例须经 adb 关机，adb 不在线不可重启', () => {
  assert.equal(
    canRestart({
      owned: false,
      adbOnline: true,
      avdName: 'Pixel',
      scopeKey: 'shared',
    }),
    true,
  );
  assert.equal(
    canRestart({
      owned: false,
      adbOnline: false,
      avdName: 'Pixel',
      scopeKey: 'shared',
    }),
    false,
  );
});

test('可重启判定：定位不到作用域或虚拟机名就无从重新拉起', () => {
  assert.equal(
    canRestart({ owned: false, adbOnline: true, avdName: 'Pixel' }),
    false,
  );
  assert.equal(
    canRestart({ owned: false, adbOnline: true, scopeKey: 'shared' }),
    false,
  );
});

const owned = (
  avdName: string,
  scopeKey: string,
  serial: string,
): RunningEmu => ({
  avdName,
  scopeKey,
  serial,
  port: Number(serial.slice('emulator-'.length)),
  pid: undefined,
  startedAt: 0,
  child: {} as ChildProcess,
});

test('重启目标：在册实例全部在内且带 child 句柄，不依赖 adb 状态', () => {
  const pixel = owned('Pixel', 'shared', 'emulator-5554');
  const tab = owned('Tab', 'project:p1', 'emulator-5556');
  const targets = restartTargets(
    [pixel, tab],
    [
      {
        serial: 'emulator-5554',
        state: 'device',
        avdName: 'Pixel',
        scopeKey: 'shared',
      },
      {
        serial: 'emulator-5556',
        state: 'offline',
        avdName: 'Tab',
        scopeKey: 'project:p1',
      },
    ],
  );
  assert.deepEqual(
    targets.map((t) => [t.avdName, t.scopeKey, t.entry]),
    [
      ['Pixel', 'shared', pixel],
      ['Tab', 'project:p1', tab],
    ],
  );
});

test('重启目标：非在册的 adb 在线实例按已解析的作用域归属', () => {
  const targets = restartTargets(
    [],
    [
      {
        serial: 'emulator-5554',
        state: 'device',
        avdName: 'Old',
        scopeKey: 'project:p2',
      },
      {
        serial: 'emulator-5558',
        state: 'device',
        avdName: 'Solo',
        scopeKey: 'shared',
      },
    ],
  );
  assert.deepEqual(
    targets.map((t) => [t.serial, t.avdName, t.scopeKey, t.entry]),
    [
      ['emulator-5554', 'Old', 'project:p2', undefined],
      ['emulator-5558', 'Solo', 'shared', undefined],
    ],
  );
});

test('重启目标：归属无从判定、adb 不在线、非模拟器的不重启', () => {
  const targets = restartTargets(
    [],
    [
      // 跨作用域同名、外部 AVD：解析不出作用域
      { serial: 'emulator-5554', state: 'device', avdName: 'Dup' },
      { serial: 'emulator-5556', state: 'device' },
      {
        serial: 'emulator-5558',
        state: 'offline',
        avdName: 'Boot',
        scopeKey: 'shared',
      },
      {
        serial: 'ABC123',
        state: 'device',
        avdName: 'Pixel',
        scopeKey: 'shared',
      },
    ],
  );
  assert.deepEqual(targets, []);
});

// 工作区可能是 CRLF：行尾不作假设
const stopSource = source.match(
  /export async function stopEmulatorBySerial[^]*?\nasync function waitAdbOffline[^]*?\n}\r?\n/,
)?.[0];
assert.ok(stopSource, '注册表外实例的关机函数必须存在');
/** vm 只认纯 JS：去掉参数与返回值上的类型标注（这两个函数只用到简单类型名） */
const stripParamTypes = (ts: string): string =>
  ts.replace(/: [\w<>[\]|]+(?=\s*[,)={])/g, '');

/** 以假 adb 跑关机函数；listDevices 决定每轮 adb devices 的结果 */
function stopBySerial(
  listDevices: () => Promise<{ serial: string; state: string }[]>,
  onKill?: () => void,
) {
  const calls: string[] = [];
  let polls = 0;
  let killedAt = -1;
  const stop = vm.runInNewContext(
    `${stripParamTypes(stopSource!).replace('export ', '')}\nstopEmulatorBySerial`,
    {
      run: async (_cmd: string, args: string[]) => {
        calls.push(args.join(' '));
        return { code: 0, stdout: '', stderr: '' };
      },
      adbDevices: async () => {
        polls++;
        return listDevices();
      },
      killEmulatorProcess: async (name: string) => {
        killedAt = polls;
        calls.push(`force-kill ${name}`);
        onKill?.();
      },
      setTimeout: (fn: () => void) => fn(),
    },
  ) as (sdk: { adb: string }, serial: string, avdName: string) => Promise<void>;
  return { stop, calls, polls: () => polls, killedAt: () => killedAt };
}

test('注册表外实例关机：emu kill 后等 adb 下线才返回，不强杀', async () => {
  let seen = 0;
  const { stop, calls, polls, killedAt } = stopBySerial(async () =>
    ++seen <= 3 ? [{ serial: 'emulator-5554', state: 'device' }] : [],
  );
  await stop({ adb: 'adb' }, 'emulator-5554', 'Pixel');
  assert.deepEqual(calls, ['-s emulator-5554 emu kill']);
  assert.equal(polls(), 4);
  assert.equal(killedAt(), -1);
});

test('注册表外实例关机：adb 查询异常按未下线处理，不误判已退出', async () => {
  let seen = 0;
  const { stop, polls, killedAt } = stopBySerial(async () => {
    seen++;
    if (seen <= 2) throw new Error('adb server 未就绪');
    return seen === 3 ? [{ serial: 'emulator-5554', state: 'device' }] : [];
  });
  await stop({ adb: 'adb' }, 'emulator-5554', 'Pixel');
  assert.equal(polls(), 4);
  assert.equal(killedAt(), -1);
});

test('注册表外实例关机：迟迟不下线按 avd 名强杀兜底，之后继续等下线', async () => {
  let online = true;
  const { stop, calls, polls, killedAt } = stopBySerial(
    () =>
      Promise.resolve(
        online ? [{ serial: 'emulator-5554', state: 'device' }] : [],
      ),
    () => {
      online = false;
    },
  );
  await stop({ adb: 'adb' }, 'emulator-5554', 'Pixel');
  assert.deepEqual(calls, ['-s emulator-5554 emu kill', 'force-kill Pixel']);
  // 快照保存可超 20 秒：强杀必须等在这之后，且强杀后仍等到 adb 下线
  assert.equal(killedAt(), 40);
  assert.equal(polls(), 41);
});
