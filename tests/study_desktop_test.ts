import {strict as assert} from 'node:assert';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createConversationStore} from '../electron/conversation_store';
import {DesktopActionSession, registerDesktopTools} from '../electron/runtime/desktop';
import {bindDesktopWindow} from '../electron/runtime/context_prepare';
import {taskSources} from '../electron/runtime/context';

test('each folder resumes its own course and keeps normal threads separate', () => {
  const baseDir = mkdtempSync(join(tmpdir(), 'study-'));
  try {
    const db = createConversationStore({baseDir});
    const project = db.registerProject(baseDir)!;
    const first = db.openStudyHome(project.id);
    assert.ok(first.id);
    assert.equal(db.get(first.id)?.workMode, 'learn');
    const main = db.appendTurn({
      conversationId: first.id, projectId: project.id,
      question: '上次学到哪里？', answer: '第一章', workMode: 'learn',
    });
    assert.equal(main.id, first.id);
    const thread = db.appendTurn({
      newConversation: true, projectId: project.id, workMode: 'learn',
      question: '解释一个公式', answer: '独立讨论',
    });
    assert.notEqual(thread.id, first.id);
    db.flush();
    const second = db.registerProject(join(baseDir, 'two'))!;
    assert.notEqual(db.openStudyHome(second.id).id, first.id);
    const again = createConversationStore({baseDir});
    assert.equal(again.openStudyHome(project.id).id, first.id);
    assert.equal(again.get(first.id)?.workspaceRoot, baseDir);
    assert.equal(again.list().length, 3);
    assert.deepEqual(again.get(first.id)?.turns.map(turn => turn.answer), ['第一章']);
    assert.deepEqual(again.get(thread.id)?.turns.map(turn => turn.answer), ['独立讨论']);
  } finally {
    rmSync(baseDir, {recursive: true, force: true});
  }
});

test('window grants never create a fake video attachment', async () => {
  const events: any[] = [];
  const session = {id:'task', events, append: async (type:string,data:any) => {
    events.push({type, data});
  }};
  await bindDesktopWindow(session as any, {hwnd: 32, pid: 80, title:'1.mp4'});
  assert.equal(taskSources(events).length, 0);
  assert.ok(events.some(e=>e.data.scopeGrants?.[0].windowIds?.includes('w-32')));
});

test('a full observation retains usable UIA results when pixels fail', async () => {
  const session = new DesktopActionSession();
  session.observation.windows = async () => [{hwnd: 1, pid: 2, title: 'notes',bbox: [0,0,200,200]}];
  session.observation.elements = async () => [{
    index: 1, hwnd: 1, name: 'Save', role: 'button', rect:[0,0,100,50],runtime_id:[1],patterns:[],
  }];
  const state = await session.observe({hwnd:1,mode:'full'},undefined,undefined,async () => {
    throw new Error('pixels unavailable');
  });
  assert.equal(state.elements[0].name,'Save');
  assert.equal(state.surface, undefined);
});

test('a desktop action returns fresh UIA state to the next decision', async () => {
  const calls: string[] = [];
  let click: any;
  registerDesktopTools({register(spec:any){if(spec.name==='click')click=spec;}} as any, {
    call: async (name:string) => {
      calls.push(name);
      return name === 'click' ? {ok:true,window:{hwnd:32}} :
        {state_id:'next',outline:[{name:'Saved'}],usedBackend:'native_uia'};
    },
  } as any,undefined,undefined,undefined,{observeActions:true,allowPixels:false} as any);
  const result = await click.execute({hwnd:32},{signal:new AbortController().signal});
  assert.deepEqual(calls,['click','get_app_state']);
  assert.equal(result.after.outline[0].name, 'Saved');
  assert.equal(result.after.state_id, 'next');
});
