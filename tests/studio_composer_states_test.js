'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const DshChat = require('../electron/renderer/dsh_chat');

const html = fs.readFileSync('electron/renderer/studio.html', 'utf8');
const chatCss = fs.readFileSync('electron/renderer/claude_chat.css', 'utf8');
const nodeHtml = (node) => (node ? node.outerHTML : '');

// 1. User messages use right-aligned pill
const userNode = DshChat.userNode('测试用户输入');
const userHtml = nodeHtml(userNode);
assert(userHtml.includes('class="dsh-user"'), 'user node root');
assert(userHtml.includes('class="dsh-bubble"'), 'user pill bubble');
assert(chatCss.includes('.dsh-user') && chatCss.includes('justify-content: flex-end'), 'user messages align right');

// 2. Assistant text has no outer card
const turnNodes = DshChat.assistantTurnNode({
  answer: '测试回复正文',
  events: [],
});
const turnHtml = turnNodes.map(nodeHtml).join('');
assert(turnHtml.includes('class="dsh-assistant"'), 'assistant container exists');
assert(!turnHtml.includes('class="dsh-assistant-card"'), 'assistant text has no outer plastic card');

// 3. Contiguous tools share one group
const toolTurn = DshChat.assistantTurnNode({
  answer: '工具执行中',
  trajectory: [
    { kind: 'tool', turn: 1, callId: 'c1', name: 'search', state: 'done', text: 'file1.txt' },
    { kind: 'tool', turn: 1, callId: 'c2', name: 'read_file', state: 'done', text: 'content' },
  ],
  events: [
    { name: 'search', arguments: {}, result: 'file1.txt' },
    { name: 'read_file', arguments: {}, result: 'content' },
  ],
}).map(nodeHtml).join('');
assert(toolTurn.includes('class="dsh-tool-group"'), 'contiguous tools share one group container');

// 4. Real reasoning is collapsed by default
const think = nodeHtml(DshChat.thinkNode('思考过程第一行\n第二行', false));
assert(think.includes('data-open="false"'), 'reasoning starts collapsed');

// 5. Errors retain full disclosure
const errorRow = nodeHtml(DshChat.toolRowNode(DshChat.toolRowModel('read', '{"path":"err.txt"}', { text: 'File not found', isError: true })));
assert(errorRow.includes('data-state="error"'), 'error state marked');
assert(errorRow.includes('File not found'), 'error disclosure retains text');

// 6. Pending permission / input is immediately above composer inside #composer-dock
const dock = html.slice(html.indexOf('id="composer-dock"'), html.indexOf('</main>'));
assert(dock.includes('id="composer-permission-ask"'), 'permission ask is inside composer dock');
assert(dock.indexOf('id="composer-permission-ask"') < dock.indexOf('id="composer-form"'), 'permission ask sits above the input form');

console.log('studio composer states test ok');
