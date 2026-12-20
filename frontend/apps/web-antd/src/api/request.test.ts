import { afterEach, describe, expect, it, vi } from 'vitest';

const notifyError = vi.hoisted(() => vi.fn());
const handleSessionExpired = vi.hoisted(() => vi.fn());
const loginState = vi.hoisted(() => ({ loginLoading: false }));

vi.mock('ant-design-vue', () => ({ message: { error: notifyError } }));
vi.mock('#/store', () => ({ useAuthStore: () => ({ ...loginState, handleSessionExpired }) }));
vi.mock('@vben/stores', () => ({ useAccessStore: () => ({ accessToken: 'test-token' }) }));

import { getLatestGitHubReleaseApi, getReleaseSyncJobApi, syncLatestGitHubReleaseApi } from './release';
import { requestClient } from './request';
import { loginApi } from './core/auth';

const adapter = requestClient.instance.defaults.adapter;

function rejectRequest(status: number, code: string) {
  requestClient.instance.defaults.adapter = async (config) => {
    throw { config, response: { status, data: { code }, headers: {} } };
  };
}

afterEach(() => {
  loginState.loginLoading = false;
  requestClient.instance.defaults.adapter = adapter;
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('登录请求', () => {
  it.each([undefined, 'invalid'])('错误缺少有效请求配置时仍保留安全的状态码（%s）', async (config) => {
    requestClient.instance.defaults.adapter = async () => {
      throw { config, response: { status: 503, data: {}, headers: {} } };
    };
    await expect(requestClient.get('/projects')).rejects.toMatchObject({ status: 503 });
    expect(notifyError).toHaveBeenCalledOnce();
  });

  it('旧版登录的第二个请求较晚失败时仍由表单统一提示', async () => {
    loginState.loginLoading = true;
    let rejectLater!: () => void;
    requestClient.instance.defaults.adapter = (config) => {
      const error = { config, response: { status: 503, data: {}, headers: {} } };
      if (config.url === '/user/info') return Promise.reject(error);
      return new Promise((_resolve, reject) => {
        rejectLater = () => reject(error);
      });
    };
    const profile = requestClient.get('/user/info');
    const codes = requestClient.get('/auth/codes');
    await expect(profile).rejects.toMatchObject({ status: 503 });
    loginState.loginLoading = false;
    rejectLater();
    await expect(codes).rejects.toMatchObject({ status: 503 });
    expect(notifyError).not.toHaveBeenCalled();
  });

  it.each(['/projects', '/auth/codes', '/user/info'])('初始化 %s 失败时不重复提示', async (path) => {
    rejectRequest(503, 'unavailable');
    loginState.loginLoading = true;
    await expect(requestClient.get(path)).rejects.toMatchObject({ status: 503 });
    expect(notifyError).not.toHaveBeenCalled();
    loginState.loginLoading = false;
    await expect(requestClient.get(path)).rejects.toMatchObject({ status: 503 });
    expect(notifyError).toHaveBeenCalledOnce();
  });

  it.each([401, 503])('失败时只交给登录表单提示（%s）', async (status) => {
    const submit = vi.fn(async (config) => {
      throw { config, response: { status, data: {}, headers: {} } };
    });
    requestClient.instance.defaults.adapter = submit;
    await expect(loginApi({ username: 'tester', password: 'fixture' }))
      .rejects.toMatchObject({ status });
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0]![0].headers.has('Authorization')).toBe(false);
    expect(handleSessionExpired).not.toHaveBeenCalled();
    expect(notifyError).not.toHaveBeenCalled();
  });
});

describe('发行请求的错误提示', () => {
  it.each([
    () => getLatestGitHubReleaseApi('shop'),
    () => syncLatestGitHubReleaseApi('shop', 'stable'),
    () => getReleaseSyncJobApi('job-1', 'shop', 'stable'),
  ])('交给页面提示缺少清单，不触发全局弹窗', async (check) => {
    rejectRequest(422, 'remote_manifest_missing');

    await expect(check()).rejects.toMatchObject({
      status: 422,
      serverCode: 'remote_manifest_missing',
    });
    expect(notifyError).not.toHaveBeenCalled();
  });

  it('其他发行请求仍显示全局提示', async () => {
    rejectRequest(500, 'internal_error');

    await expect(requestClient.get('/releases')).rejects.toMatchObject({ status: 500 });
    expect(notifyError).toHaveBeenCalledOnce();
  });

  it('后台检查仍走统一会话过期流程', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    rejectRequest(401, 'authentication_required');

    await expect(getLatestGitHubReleaseApi('shop')).rejects.toMatchObject({ status: 401 });
    expect(handleSessionExpired).toHaveBeenCalledOnce();
    expect(notifyError).not.toHaveBeenCalled();
  });
});

describe('一键安装请求的错误提示', () => {
  it('轮询失败交给对应项目展示，避免重复弹窗', async () => {
    rejectRequest(409, 'install_plan_changed');
    await expect(requestClient.get('/installations')).rejects.toMatchObject({
      serverCode: 'install_plan_changed',
      status: 409,
    });
    expect(notifyError).not.toHaveBeenCalled();
  });
});
