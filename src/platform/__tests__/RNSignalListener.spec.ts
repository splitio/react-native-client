import { RNSignalListener } from '../RNSignalListener';
import { AppStateMock } from './AppState.mock';

jest.doMock('react-native/Libraries/AppState/AppState', () => AppStateMock);

const syncManagerMockWithPushManager = {
  flush: jest.fn(),
  pushManager: { resume: jest.fn(), pause: jest.fn() },
  pollingManager: { syncAll: jest.fn() },
};
const settingsMock = {
  log: { debug: jest.fn() },
  flushDataOnBackground: true,
  scheduler: { featuresRefreshRate: 100 },
  sync: { enabled: true },
};

describe('RNSignalListener', () => {
  beforeEach(() => {
    AppStateMock.mockClear();
    syncManagerMockWithPushManager.flush.mockClear();
    syncManagerMockWithPushManager.pushManager.pause.mockClear();
    syncManagerMockWithPushManager.pushManager.resume.mockClear();
  });

  test('starting in foreground', async () => {
    // @ts-expect-error. SyncManager mock partially implemented
    const signalListener = new RNSignalListener({ syncManager: syncManagerMockWithPushManager, settings: settingsMock });

    // Starting with app in foreground
    AppStateMock.currentState = 'active';
    signalListener.start();
    expect(AppStateMock.addEventListener).toBeCalledTimes(1);
    expect(syncManagerMockWithPushManager.pushManager.resume).toBeCalledTimes(1);

    // Going to background should be handled
    AppStateMock._emitChangeEvent('background');
    expect(syncManagerMockWithPushManager.flush).toBeCalledTimes(1);
    expect(syncManagerMockWithPushManager.pushManager.pause).toBeCalledTimes(1);

    // Handling another background event, which shouldn't happen, have no effect
    AppStateMock._emitChangeEvent('background');
    expect(syncManagerMockWithPushManager.flush).toBeCalledTimes(1);
    expect(syncManagerMockWithPushManager.pushManager.pause).toBeCalledTimes(1);

    // Wait for features refresh rate to validate that syncAll is called when resuming foreground
    expect(syncManagerMockWithPushManager.pollingManager!.syncAll).toBeCalledTimes(0);
    await new Promise((resolve) => setTimeout(resolve, settingsMock.scheduler.featuresRefreshRate + 20));

    // Going to foreground should be handled
    AppStateMock._emitChangeEvent('inactive');
    expect(syncManagerMockWithPushManager.pushManager.resume).toBeCalledTimes(2);
    expect(syncManagerMockWithPushManager.pollingManager!.syncAll).toBeCalledTimes(1);

    // Handling another foreground event, have no effect
    AppStateMock._emitChangeEvent('active');
    AppStateMock._emitChangeEvent('inactive');
    AppStateMock._emitChangeEvent('inactive');
    expect(syncManagerMockWithPushManager.pushManager.resume).toBeCalledTimes(2);

    // Going to background should be handled again
    AppStateMock._emitChangeEvent('background');
    expect(syncManagerMockWithPushManager.flush).toBeCalledTimes(2);
    expect(syncManagerMockWithPushManager.pushManager.pause).toBeCalledTimes(2);

    // Validate that syncAll is not called if singleSync is enabled
    settingsMock.sync.enabled = false;
    await new Promise((resolve) => setTimeout(resolve, settingsMock.scheduler.featuresRefreshRate));

    // Going to foreground should be handled again
    AppStateMock._emitChangeEvent('active');
    expect(syncManagerMockWithPushManager.pushManager.resume).toBeCalledTimes(3);
    expect(syncManagerMockWithPushManager.pollingManager!.syncAll).toBeCalledTimes(1);

    // Stopping RNSignalListener
    signalListener.stop(); // @ts-ignore access private property
    expect(signalListener._appStateSubscription.remove).toBeCalledTimes(1);
    expect(syncManagerMockWithPushManager.flush).toBeCalledTimes(2);
    expect(syncManagerMockWithPushManager.pushManager.pause).toBeCalledTimes(2);
    expect(syncManagerMockWithPushManager.pushManager.resume).toBeCalledTimes(3);
  });

  test('starting in background & without flushDataOnBackground', () => {
    const signalListener = new RNSignalListener({
      // @ts-expect-error. SyncManager mock partially implemented
      syncManager: syncManagerMockWithPushManager, // @ts-expect-error. Settings mock partially implemented
      settings: { ...settingsMock, flushDataOnBackground: undefined },
    });

    // Starting with app in background
    AppStateMock.currentState = 'background';
    signalListener.start();
    expect(AppStateMock.addEventListener).toBeCalledTimes(1);
    expect(syncManagerMockWithPushManager.flush).toBeCalledTimes(0);
    expect(syncManagerMockWithPushManager.pushManager.pause).toBeCalledTimes(1);
    expect(syncManagerMockWithPushManager.pushManager.resume).toBeCalledTimes(0);
  });
});

describe('RNSignalListener with SDK factory', () => {
  const fetchedUrls: string[] = [];
  let onAuth: () => void;
  const authCalled = new Promise<void>((resolve) => (onAuth = resolve));
  const mockResponse = (body: any) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  const authCalls = () => fetchedUrls.filter((url) => url.includes('/auth')).length;

  beforeAll(() => {
    // @ts-ignore
    global.fetch = jest.fn((url: string) => {
      fetchedUrls.push(url);
      if (url.includes('/auth')) {
        onAuth();
        return mockResponse({ pushEnabled: false });
      }
      if (url.includes('/splitChanges')) return mockResponse({ ff: { d: [], s: -1, t: 1 }, rbs: { d: [], s: -1, t: 1 } });
      if (url.includes('/memberships')) return mockResponse({ ms: { k: [] }, ls: { k: [] } });
      return mockResponse({});
    });
  });

  beforeEach(() => {
    AppStateMock.mockClear();
  });

  test('SDK instantiated in background does not connect to streaming until the app transitions to foreground', async () => {
    AppStateMock.currentState = 'background';

    const { SplitFactory } = require('../../index');
    const factory = SplitFactory({ core: { authorizationKey: 'sdk-key', key: 'user' } });
    const client = factory.client();

    // Initial sync is performed. When the SDK is ready, the PushManager has already been started (after the cache validation), and in case
    // of connecting, `/auth` would be called in the next event-loop cycle
    await client.whenReady();
    expect(fetchedUrls.some((url) => url.includes('/splitChanges'))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve));
    expect(authCalls()).toBe(0); // but streaming is not connected

    AppStateMock._emitChangeEvent('active');
    await authCalled; // streaming connects when resumed
    expect(authCalls()).toBe(1);

    await client.destroy();
  });
});
