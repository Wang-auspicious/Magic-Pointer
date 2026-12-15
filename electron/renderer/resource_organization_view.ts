import type {
  ResourceCollectionApi,
  ResourceProposal,
} from '../resource_collection_api';

declare global {
  var ResourceOrganizationView: {
    draft(proposal: ResourceProposal, zh?: boolean): string;
    render(
      host: HTMLElement,
      proposals: ResourceProposal[],
      api: ResourceCollectionApi,
    ): void;
    forProject(
      projectId: string,
      api: ResourceCollectionApi,
    ): (host: HTMLElement) => void;
  };
}

(() => {
  const chinese = () => document.documentElement.lang.startsWith('zh');

  function draft(p: ResourceProposal, zh = true): string {
    return zh
      ? `针对「${p.projectName}」准备开发提案：${p.proposal}\n\n参考资料：《${p.title}》（Library ID: ${p.resourceId}）\n关联依据：${p.evidence}\n\n请先从 Library 阅读原文，再结合项目现状写出值得借鉴的做法、最小改动和验证办法。`
      : `Prepare a proposal for ${p.projectName}: ${p.proposal}\n\nReference: ${p.title} (Library ID: ${p.resourceId})\nEvidence: ${p.evidence}\n\nRead the saved source in Library. Relate it to the current project, then propose a concrete change and a way to verify it.`;
  }

  function render(
    host: HTMLElement,
    proposals: ResourceProposal[],
    api: ResourceCollectionApi,
  ): void {
    host.replaceChildren();
    host.hidden = proposals.length === 0;
    if (host.hidden) {
      return;
    }
    const zh = chinese();
    const heading = document.createElement('h3');
    heading.textContent = zh
      ? '来自收藏的项目提案'
      : 'Project proposals from your library';
    host.append(heading);
    for (const p of proposals) {
      const card = document.createElement('article');
      card.className = 'rl-proposal';
      const project = document.createElement('small');
      project.textContent = p.projectName;
      const title = document.createElement('strong');
      title.textContent = p.proposal;
      const evidence = document.createElement('p');
      evidence.textContent = p.evidence;
      const source = document.createElement('button');
      source.type = 'button';
      source.className = 'rl-proposal-source';
      source.textContent = (zh ? '来源 · ' : 'Source · ') + p.title;
      source.onclick = () => {
        ResourcePreviewView.create().show({
          title: p.title,
          subtitle: zh ? '资料原文' : 'Library source',
          container: host,
          restoreFocus: () => source.focus({preventScroll: true}),
          load: async () => {
            const response = await api.request('preview', {
              id: p.resourceId,
              material: 'original',
            });
            if (!response.ok || !response.preview) {
              throw new Error(
                response.error || (zh ? '无法读取资料' : 'Source unavailable'),
              );
            }
            return response.preview;
          },
          openExternal: async () => {
            const response = await api.request('open-original', {
              id: p.resourceId,
              material: 'original',
            });
            if (!response.ok) {
              throw new Error(
                response.error || (zh ? '无法打开资料' : 'Source unavailable'),
              );
            }
          },
        });
      };
      const prepare = document.createElement('button');
      prepare.type = 'button';
      prepare.className = 'rl-proposal-prepare';
      prepare.textContent = zh ? '起草项目提案' : 'Draft project proposal';
      const error = document.createElement('p');
      error.hidden = true;
      error.setAttribute('role', 'status');
      prepare.onclick = () => {
        host.dispatchEvent(
          new CustomEvent('mp:resource-proposal', {
            bubbles: true,
            detail: {
              proposal: p,
              reportError: (reason: string) => {
                error.textContent = reason;
                error.hidden = false;
              },
            },
          }),
        );
      };
      card.append(project, title, evidence, source, prepare, error);
      host.append(card);
    }
  }

  function forProject(
    projectId: string,
    api: ResourceCollectionApi,
  ): (host: HTMLElement) => void {
    let current: HTMLElement;
    let result: Promise<ResourceProposal[]> | undefined;
    return host => {
      current = host;
      host.hidden = true;
      result ??= api.request('project-inbox', {projectId}).then(response => {
        if (!response.ok) {
          throw new Error(response.error || 'Project inbox unavailable');
        }
        return response.proposals || [];
      });
      void result
        .then(proposals => {
          if (current === host && host.isConnected) {
            render(host, proposals, api);
          }
        })
        .catch(reason => {
          result = undefined;
          if (current === host && host.isConnected) {
            host.hidden = false;
            host.textContent = String(
              reason instanceof Error ? reason.message : reason,
            );
          }
        });
    };
  }

  globalThis.ResourceOrganizationView = {draft, render, forProject};
})();
