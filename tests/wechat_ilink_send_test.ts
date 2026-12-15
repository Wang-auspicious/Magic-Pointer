import assert from 'node:assert/strict';
import test from 'node:test';
import {WeixinIlinkClient} from '../electron/wechat_ilink_client';

test('a WeChat refusal in a successful HTTP response is reported to the caller', async () => {
  const client = new WeixinIlinkClient({
    fetchImpl: async () => Response.json({ret: 0, errcode: -14, errmsg: 'session expired'}),
  });
  await assert.rejects(
    client.sendTextMessage({token: 'local-test', toUserId: 'owner', text: 'hello'}),
    {name: 'IlinkSendRejected', code: -14},
  );
});
