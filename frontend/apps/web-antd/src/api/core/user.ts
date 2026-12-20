import type { UserInfo } from '@vben/types';

import { requestClient } from '#/api/request';

export type FuwuUserInfo = Pick<
  UserInfo,
  'avatar' | 'desc' | 'homePath' | 'realName' | 'roles' | 'userId' | 'username'
> & {
  permissions?: string[];
};

/**
 * 获取用户信息
 */
export async function getUserInfoApi() {
  return requestClient.get<FuwuUserInfo>('/user/info');
}
