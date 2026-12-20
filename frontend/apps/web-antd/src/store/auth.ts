import type { AuthApi, FuwuUserInfo } from '#/api';

import { ref } from 'vue';
import { useRouter } from 'vue-router';

import { LOGIN_PATH } from '@vben/constants';
import { preferences } from '@vben/preferences';
import { resetAllStores, useAccessStore, useUserStore } from '@vben/stores';

import { notification } from 'ant-design-vue';
import { defineStore } from 'pinia';

import { getAccessCodesApi, getUserInfoApi, loginApi, logoutApi } from '#/api';
import { $t } from '#/locales';
import { sanitizeRedirectPath } from '#/router/redirect';

type LoginProfile = FuwuUserInfo & { permissions: string[] };

async function resolveLoginProfile(user: AuthApi.LoginResult['user']): Promise<LoginProfile> {
  if (
    user &&
    typeof user.id === 'string' && user.id.trim() &&
    typeof user.username === 'string' && user.username.trim() &&
    typeof user.displayName === 'string' &&
    typeof user.homePath === 'string' &&
    Array.isArray(user.roles) &&
    user.roles.every((role) => typeof role === 'string') &&
    Array.isArray(user.permissions) &&
    user.permissions.every((code) => typeof code === 'string')
  ) {
    // 与 /user/info 的字段和角色映射保持一致，避免进入项目列表前重复请求。
    return {
      ...user,
      avatar: '',
      desc: '项目范围与权限由服务端账号配置授予',
      realName: user.displayName,
      roles: user.roles.includes('superadmin') ? [...user.roles, 'super'] : user.roles,
      userId: user.id,
    };
  }

  // 兼容只返回会话或用户字段不完整的旧服务。
  const [profile, permissions] = await Promise.all([
    getUserInfoApi(),
    getAccessCodesApi(),
  ]);
  return { ...profile, permissions };
}

export const useAuthStore = defineStore('auth', () => {
  const accessStore = useAccessStore();
  const userStore = useUserStore();
  const router = useRouter();

  const loginLoading = ref(false);

  /**
   * 异步处理登录操作
   * Asynchronously handle the login process
   * @param params 登录表单数据
   */
  async function authLogin(
    params: AuthApi.LoginParams,
    onSuccess?: () => Promise<void> | void,
  ) {
    // 回车和按钮点击可能在同一次渲染前连续触发。
    if (loginLoading.value) return { userInfo: null };

    let userInfo: LoginProfile | null = null;
    loginLoading.value = true;
    try {
      const { accessToken, user } = await loginApi(params);
      if (typeof accessToken !== 'string' || !accessToken.trim()) {
        throw new Error('登录响应缺少会话');
      }
      accessStore.setAccessToken(accessToken);
      userInfo = await resolveLoginProfile(user);
      userStore.setUserInfo(userInfo);
      accessStore.setAccessCodes(userInfo.permissions);

      if (accessStore.loginExpired) {
        accessStore.setLoginExpired(false);
      } else if (onSuccess) {
        await onSuccess();
      } else {
        const redirectPath =
          sanitizeRedirectPath(router.currentRoute.value.query.redirect) ??
          sanitizeRedirectPath(userInfo.homePath) ??
          sanitizeRedirectPath(preferences.app.defaultHomePath) ??
          '/';
        const failure = await router.push(redirectPath);
        if (failure && router.currentRoute.value.path === LOGIN_PATH) {
          throw new Error('登录后未能进入目标页面');
        }
      }

      if (userInfo.realName) {
        notification.success({
          description: `${$t('authentication.loginSuccessDesc')}：${userInfo.realName}`,
          duration: 3,
          message: $t('authentication.loginSuccess'),
        });
      }
    } catch (error) {
      // 登录或项目范围初始化失败时，清除本次登录状态并使用统一的提示。
      const code = (error as { code?: string } | null)?.code;
      const timedOut = code === 'ECONNABORTED' || code === 'ETIMEDOUT';
      userInfo = null;
      accessStore.setIsAccessChecked(false);
      accessStore.setAccessMenus([]);
      accessStore.setAccessRoutes([]);
      accessStore.setAccessToken(null);
      accessStore.setRefreshToken(null);
      accessStore.setAccessCodes([]);
      userStore.setUserInfo(null);
      notification.error({
        description: timedOut
          ? '服务器响应超时，请稍后重试。'
          : '登录失败，请检查账号密码或服务连接',
        duration: 3,
        message: '登录失败',
      });
    } finally {
      loginLoading.value = false;
    }

    return {
      userInfo,
    };
  }

  async function logout(redirect: boolean = true) {
    try {
      await logoutApi();
    } catch {
      // 不做任何处理
    }
    resetAllStores();
    accessStore.setLoginExpired(false);

    const redirectPath = sanitizeRedirectPath(router.currentRoute.value.fullPath);
    const defaultPath = sanitizeRedirectPath(preferences.app.defaultHomePath);
    await router.replace({
      path: LOGIN_PATH,
      query: redirect
        && redirectPath && redirectPath !== defaultPath
        ? { redirect: redirectPath }
        : {},
    });
  }

  async function handleSessionExpired() {
    if (router.currentRoute.value.path === LOGIN_PATH) {
      resetAllStores();
      accessStore.setLoginExpired(false);
      return;
    }

    accessStore.setAccessToken(null);
    if (
      preferences.app.loginExpiredMode === 'modal' &&
      accessStore.isAccessChecked
    ) {
      accessStore.setLoginExpired(true);
      return;
    }

    await logout();
  }

  async function fetchUserInfo() {
    const userInfo = await getUserInfoApi();
    userStore.setUserInfo(userInfo);
    return userInfo;
  }

  function $reset() {
    loginLoading.value = false;
  }

  return {
    $reset,
    authLogin,
    fetchUserInfo,
    handleSessionExpired,
    loginLoading,
    logout,
  };
});
