import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {resourceCollection} from '../electron/resource_collection_contract';
import {prepareWechatMaterial} from '../electron/wechat_agent_material';

test('reads archived article beyond excerpt and labels only actual image evidence', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'wechat-evidence-'));
  t.after(() => rm(folder, {force: true, recursive: true}));
  const entry = {id: 'i', capturedAt: 1, media: 'text', relPath: '', collection:
    resourceCollection({postPath: 'post.json', sourceExcerpt: '预览'})};
  const article = '段落'.repeat(4000) + '全文末尾';
  await writeFile(join(folder, 'post.json'), JSON.stringify({
    title: '文章', text: article, url: 'https://mp.weixin.qq.com/s/demo', media: [],
  }));
  assert.equal((await prepareWechatMaterial(entry, folder)).text, article);
  await writeFile(join(folder, 'post.json'), JSON.stringify({
    title: '微信图片收藏', text: '[微信图片]', url: '', media: [
      {kind: 'image', localPath: '1.jpg'}, {kind: 'image', localPath: '2.jpg'},
    ],
  }));
  const material = await prepareWechatMaterial(entry, folder, {
    recognizeImage: async path => path.endsWith('1.jpg') ? '项目会议纪要\n预算 350 元' : '',
  });
  assert.match(material.title, /项目会议纪要/);
  assert.ok(material.tags.includes('会议'));
  assert.match(material.text, /预算 350 元/);
  assert.match(material.coverage, /图片 2.*未能读取/);
  const recognizeImage = async () => '09:41 5G 80%\n小周\n周六西湖徒步集合地点';
  const fallback = await prepareWechatMaterial(entry, folder, {
    recognizeImage,
    classifyImage: async () => {throw new Error('offline');},
  });
  assert.equal(fallback.title, '周六西湖徒步集合地点');
  let requests = 0;
  const options = {recognizeImage, classifyImage: async (evidence: string) => {
    requests++;
    assert.match(evidence, /西湖徒步/);
    return {title: '西湖徒步集合安排', category: '户外活动'};
  }};
  const semantic = await prepareWechatMaterial(entry, folder, options);
  assert.equal(semantic.title, '西湖徒步集合安排');
  assert.ok(semantic.tags.includes('户外活动'));
  assert.equal(requests, 1);
  entry.collection.title = '我自己取的名字';
  assert.equal((await prepareWechatMaterial(entry, folder, options)).title, '我自己取的名字');
  const command = '只收藏，不用回复';
  entry.collection.title = command;
  await writeFile(join(folder, 'post.json'), JSON.stringify({
    title: command, text: command, media: [{kind: 'image', localPath: '1.jpg'}],
  }));
  assert.equal((await prepareWechatMaterial(entry, folder, options)).title, '西湖徒步集合安排');
});
