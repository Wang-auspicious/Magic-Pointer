import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {mkdtemp, writeFile, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runRuntime} from '../electron/runtime/index';
import {resourceCollection} from '../electron/resource_collection_contract';

const chat = require('../electron/renderer/chat_view');
const markdown = require('../electron/renderer/chat_markdown');

test('web reads show bounded prose instead of a transport record', () => {
  const input = {url: 'https://example.org/article', description:'查看原文'};
  const output = JSON.stringify({...input,totalChars:31417,content:'第一段\n\n第二段' + '正文'.repeat(4000)});
  for (const name of ['Web.fetch','WebFetch','web_fetch']) {
    const model = chat.toolRowModel(name, JSON.stringify(input), {text:output,isError:false});
    const html = chat.toolRowNode(model).outerHTML;
    assert.ok(html.includes('第二段'));
    assert.ok(!html.includes('totalChars') && !html.includes('\\n') && html.length < 6500);
    assert.match(html, /mp-chat-web-read/);
  }
});
test('web previews recover saved prose before the clipped tool result boundary', () => {
  const input = {url:'https://example.org/lesson'};
  const raw = JSON.stringify({...input, content:'Jump to content\n\nMenu\n\n' +
    '今天学习开普勒第二定律。相同时间内扫过的面积相等。'.repeat(8)});
  const clipped = raw.slice(0, -25) + '\n[3000 characters total; middle omitted. Use ToolResult.read with tool_call_id=demo]\n' + raw.slice(-8);
  const model = chat.toolRowModel('Fetch', JSON.stringify(input), {text:clipped,isError:false});
  const html = chat.toolRowNode(model).outerHTML;
  assert.match(html, /开普勒第二定律/);
  assert.doesNotMatch(html, /Jump to content|middle omitted|tool_call_id|totalChars/);
});
test('saved check-ins keep the question as prose without mounting a quiz', () => {
  const html = markdown.render('前文\n\n:::checkin\n{"prompt":"为何变化？","options":["A","B"]}\n:::\n\n后文').outerHTML;
  assert.match(html,/为何变化/);
  assert.doesNotMatch(html,/mp-checkin|思考校验|options/);
});
test('consecutive web reads collapse and the answer has no permanent usage footer', () => {
  const row = {kind:'tool',name:'Web.fetch',text:'{"url":"https://example.org"}',result:'{"content":"同一页"}',state:'done'};
  const html = chat.assistantTurnNode({trajectory:[{...row,callId:'a'},{...row,callId:'b'}],answer:'结论',timingMs:5000},'group').map((n:any)=>n.outerHTML).join('');
  assert.equal(html.split('同一页').length,2);
  assert.ok(!html.includes('mp-chat-run-meta'));
});
test('local navigation resolves the last reference without a model and does not guess ambiguous titles', async t => {
  const root=await mkdtemp(join(tmpdir(),'mp-library-open-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder=join(root,'stash');
  await mkdir(folder);
  const items=['双色溶图入门','读书笔记'].map((title,i)=>({
    id:'post-'+i,relPath:i+'.md',media:'text',capturedAt:1,collection:resourceCollection({title,platform:'xiaohongshu'}),
  }));
  await writeFile(join(folder,'index.json'),JSON.stringify(items));
  const ask = (question:string, answer:string)=>runRuntime({
    question,conversationId:'library-open',turns:[{question:'怎么画',answer}],
  },{root,userDataDir:root});
  const q='computer use打开MP的资源页找到上面提到的这个帖子详情给我看';
  const opened=await ask(q,'你先把那篇《双色溶图》在浏览器里打开。');
  assert.equal(opened.command?.resourceId,'post-0');
  assert.equal(opened.usedBackend,'resource_library');
  const uncertain=await ask(q,'参考《读书笔记》和《双色溶图入门》。');
  assert.ok(!uncertain.command?.resourceId);
  assert.match(uncertain.answer,/读书笔记/);
  const list=await ask('打开资源库','');
  assert.equal(list.command?.type,'resources');
  assert.ok(!list.command?.resourceId);
});
