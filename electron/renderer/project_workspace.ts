interface ProjectConversation
  extends ConversationActivityInput, ProjectMembership {
  id: string;
  studyHome?: boolean;
  title?: string;
  workspaceRoot?: string;
  updatedAt?: number;
}

interface ProjectWorkspaceOptions {
  data: MagicPointerDataApi;
  onBack(): void;
  onSubmit(prompt: string): void;
  onOpenMain(): Promise<void>;
  onPanel(kind: 'vault' | 'resources' | 'files'): void;
  onChanged(project: MagicPointerProject): void;
  draft?: string;
  submissionError?: string;
  onDraftChange?(text: string): void;
}

interface ProjectWorkspaceApi {
  create(
    host: HTMLElement,
    data: MagicPointerDataApi,
    onCreated: (project: MagicPointerProject) => void,
    initialName?: string,
  ): void;
  mount(
    host: HTMLElement,
    project: MagicPointerProject,
    conversations: readonly ProjectConversation[],
    options: ProjectWorkspaceOptions,
  ): void;
}

declare global {
  var ProjectWorkspace: ProjectWorkspaceApi;
}

(() => {
  function showDialog(dialog: HTMLDialogElement): void {
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
      }
    });
    dialog.showModal();
  }

  document.addEventListener('pointerdown', event => {
    document
      .querySelectorAll<HTMLDetailsElement>('.mp-project-menu[open]')
      .forEach(menu => {
        if (!menu.contains(event.target as Node)) {
          menu.open = false;
        }
      });
  });
  function escape(value: unknown): string {
    return String(value ?? '').replace(/[&<>"']/g, character => {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      }[character]!;
    });
  }

  function fileName(file: string): string {
    return file.split(/[\\/]/).pop() || file;
  }

  function action(label: string, key: string, primary = false): string {
    return `<button type="button" class="mp-project-button${primary ? ' is-primary' : ''}" data-project-action="${key}">${label}</button>`;
  }

  function create(
    host: HTMLElement,
    data: MagicPointerDataApi,
    onCreated: (project: MagicPointerProject) => void,
    initialName = '',
  ): void {
    const dialog = document.createElement('dialog');
    dialog.className = 'mp-project-editor';
    dialog.innerHTML = `<form>
      <header><h2>${studioLabel('Create project')}</h2><button type="button" data-project-editor-close aria-label="${studioLabel('Close')}">×</button></header>
      <label>${studioLabel('Name')}<input name="name" value="${escape(initialName)}" maxlength="120" placeholder="${studioLabel('Name your project')}" required></label>
      <label>${studioLabel('Description (optional)')}<textarea name="description" rows="4" maxlength="2000" placeholder="${studioLabel('What are you working on?')}"></textarea></label>
      <p class="mp-project-status" data-project-edit-error role="status"></p>
      <footer><button type="button" class="mp-project-button" data-project-editor-close>${studioLabel('Cancel')}</button><button type="submit" class="mp-project-button is-primary">${studioLabel('Create project')}</button></footer>
    </form>`;
    host.append(dialog);
    dialog
      .querySelectorAll('[data-project-editor-close]')
      .forEach(button =>
        button.addEventListener('click', () => dialog.close()),
      );
    dialog.addEventListener('close', () => dialog.remove(), {once: true});
    dialog.querySelector('form')!.addEventListener('submit', event => {
      event.preventDefault();
      event.stopPropagation();
      const submit =
        dialog.querySelector<HTMLButtonElement>('[type="submit"]')!;
      if (submit.disabled) {
        return;
      }
      const values = new FormData(event.currentTarget as HTMLFormElement);
      submit.disabled = true;
      void data
        .createProject({
          name: String(values.get('name') || ''),
          description: String(values.get('description') || ''),
        })
        .then(result => {
          if (!result.ok || !result.project) {
            throw new Error(
              result.error || studioLabel('Could not create project. Try again.'),
            );
          }
          if (dialog.isConnected && dialog.open) {
            dialog.close();
            onCreated(result.project);
          }
        })
        .catch(error => {
          dialog.querySelector('[data-project-edit-error]')!.textContent =
            error instanceof Error ? error.message : String(error);
        })
        .finally(() => {
          submit.disabled = false;
        });
    });
    showDialog(dialog);
  }

  function mount(
    host: HTMLElement,
    initialProject: MagicPointerProject,
    conversations: readonly ProjectConversation[],
    options: ProjectWorkspaceOptions,
  ): void {
    let project = initialProject;
    let chatDraft = options.draft || '';
    let submissionError = options.submissionError || '';
    let saving = false;
    let submitting = false;
    let textDraft: MagicPointerProjectTextInput = {title: '', content: ''};
    let pendingTextTitle = '';
    let statusText = '';
    const root = document.createElement('section');
    root.className = 'mp-project-workspace';
    root.setAttribute('aria-label', project.name);
    host.replaceChildren(root);

    function status(message: string): void {
      statusText = message;
      const target = root.querySelector<HTMLElement>('[data-project-status]');
      if (target) {
        target.textContent = message;
        target.hidden = !message;
      }
    }

    function paint(): void {
      root.setAttribute('aria-label', project.name);
      const rows = conversations
        .filter(row => !row.studyHome && ProjectScope.contains(project, row))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      const active = document.activeElement as HTMLElement | null;
      const focusedMenu = [
        ...root.querySelectorAll('.mp-project-menu summary'),
      ].indexOf(active!);
      chatDraft =
        root.querySelector<HTMLTextAreaElement>('.mp-project-compose textarea')
          ?.value ?? chatDraft;
      const search =
        root.querySelector<HTMLInputElement>('[data-project-chat-search]')
          ?.value || '';
      root.innerHTML = `
        <nav class="mp-project-breadcrumb" aria-label="Project navigation">
          ${action(studioLabel('Projects'), 'back')}<span aria-hidden="true">/</span><span>${escape(project.name)}</span>
        </nav>
        <header class="mp-project-heading">
          <div><h1>${escape(project.name)}</h1>${project.description ? `<p>${escape(project.description)}</p>` : `<p>${studioLabel('Add a description to keep your work in focus.')}</p>`}</div>
          <div class="mp-project-heading-actions">
            ${action(studioLabel('Edit details'), 'details')}
            <details class="mp-project-menu">
              <summary class="mp-project-button" aria-label="Project actions">···</summary>
              <div>
                ${action(project.starred ? studioLabel('Unstar project') : studioLabel('Star project'), 'star')}
                ${action(project.archived ? studioLabel('Restore project') : studioLabel('Archive project'), project.archived ? 'restore' : 'archive')}
              </div>
            </details>
          </div>
        </header>
        <p class="mp-project-status" data-project-status role="status" ${submissionError ? '' : 'hidden'}>${escape(submissionError)}</p>
        ${project.archived ? `<div class="mp-project-archive-note"><p>${studioLabel('This project is archived. Your chats, instructions, and files are saved.')}</p>${action(studioLabel('Restore project'), 'restore')}</div>` : ''}
        <div class="mp-project-columns">
          <div class="mp-project-chats">
            ${
              project.archived
                ? ''
                : `<section class="mp-course-home">
              <h2>${studioT('course.home')}</h2>
              <p>${studioT('course.resume')}</p>
              <div>${action(studioT('course.continue'), 'main', true)}
                ${project.root ? action(studioT('course.files'), 'files-panel') : ''}
                ${action(studioT('course.vault'), 'vault')}${action(studioT('course.resources'), 'resources')}</div>
            </section>
            <form class="mp-project-compose">
              <textarea name="prompt" rows="2" aria-label="${studioT('course.question')}" placeholder="${studioT('course.question')}" required></textarea>
              <div><span>${studioT('course.shared')}</span><button class="mp-project-button is-primary" type="submit">${studioT('course.new')} <span aria-hidden="true">↑</span></button></div>
            </form>`
            }
            <div class="mp-project-section-heading"><h2>${studioLabel('Chats')}</h2><span>${rows.length}</span></div>
            <label class="mp-project-chat-search"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5"/><path d="m12.5 12.5 4.5 4.5"/></svg><input type="search" placeholder="${studioLabel('Search chats')}" aria-label="Search project chats" data-project-chat-search></label>
            <div class="mp-project-chat-list">${rows
              .map(
                row => `
              <button type="button" class="mp-project-chat" data-open="${escape(row.id)}" data-project-chat-title="${escape(row.title || studioLabel('Untitled'))}">
                <span><strong>${escape(row.title || studioLabel('Untitled'))}</strong>${row.hasPendingWork || row.lastFailed ? `<small>${escape(ConversationState.label(ConversationState.derive(row)))}</small>` : ''}</span>
                ${row.updatedAt ? `<time datetime="${new Date(row.updatedAt).toISOString()}">${escape(new Date(row.updatedAt).toLocaleDateString(undefined, {month: 'short', day: 'numeric'}))}</time>` : ''}
              </button>`,
              )
              .join('')}
              <p class="mp-project-empty" data-project-no-chats ${rows.length ? 'hidden' : ''}>${studioLabel('Your project chats will appear here.')}</p>
            </div>
          </div>
          <aside class="mp-project-context" aria-label="Project context">
            <section data-project-inbox></section>
            <section>
              <div class="mp-project-section-heading"><h2>${studioLabel('Instructions')}</h2>${action(studioLabel('Edit'), 'instructions')}</div>
              <p class="mp-project-instructions ${project.instructions ? '' : 'is-empty'}">${escape(project.instructions || studioLabel('Set how Learning harness should respond in this project.'))}</p>
            </section>
            <section>
              <div class="mp-project-section-heading"><h2>${studioLabel('Files')} <span>${(project.documents?.length || 0) + (project.sharedFiles?.length || 0)}</span></h2><details class="mp-project-menu"><summary class="mp-project-button">${studioLabel('Add')}</summary><div>${action(studioLabel('Upload files'), 'files')}${action(studioLabel('Add text content'), 'add-text')}${action(studioLabel('Link local files'), 'link-files')}</div></details></div>
              <p class="mp-project-context-note">${studioLabel('Available to every chat in this project.')}</p>
              <ul class="mp-project-files">${(project.documents || []).map(document => `<li><button class="mp-project-file-name" type="button" data-project-action="preview-file" data-document-id="${escape(document.id)}"><span>${escape(document.name)}</span><small>${document.size < 1024 ? `${document.size} B` : `${Math.ceil(document.size / 1024)} KB`}</small></button><button type="button" data-project-action="remove-document" data-document-id="${escape(document.id)}" aria-label="Remove ${escape(document.name)} from project">×</button></li>`).join('')}${(project.sharedFiles || []).map((file, index) => `<li title="${escape(file)}"><button class="mp-project-file-name" type="button" data-project-action="preview-linked" data-file-index="${index}"><span>${escape(fileName(file))}</span><small>${studioLabel('Linked file')}</small></button><button type="button" data-project-action="remove-file" data-file-index="${index}" aria-label="Remove ${escape(fileName(file))} from project">×</button></li>`).join('')}</ul>
              ${pendingTextTitle ? `<div class="mp-project-pending-file" aria-busy="true" role="status"><span>${escape(pendingTextTitle)}</span><small>${studioLabel('Adding…')}</small></div>` : ''}
              ${project.sharedFiles?.length || project.documents?.length || pendingTextTitle ? '' : `<p class="mp-project-empty">${studioLabel('Add reference documents, notes, or images.')}</p>`}
            </section>
            ${project.root ? `<section class="mp-project-location"><h2>${studioLabel('Local folder')}</h2><p>${escape(project.root)}</p>${action(studioLabel('Open folder'), 'folder')}</section>` : ''}
          </aside>
        </div>`;
      const composer = root.querySelector<HTMLTextAreaElement>(
        '.mp-project-compose textarea',
      );
      if (composer) {
        composer.value = chatDraft;
        syncSubmitState();
      }
      const searchInput = root.querySelector<HTMLInputElement>(
        '[data-project-chat-search]',
      )!;
      searchInput.value = search;
      searchInput.dispatchEvent(new Event('input', {bubbles: true}));
      status(statusText);
      root
        .querySelectorAll<HTMLDetailsElement>('.mp-project-menu')
        .forEach(menu => {
          const trigger = menu.querySelector('summary')!;
          trigger.setAttribute('aria-haspopup', 'menu');
          trigger.setAttribute('aria-expanded', String(menu.open));
          menu.querySelector(':scope > div')!.setAttribute('role', 'menu');
          menu.querySelectorAll<HTMLButtonElement>('button').forEach(button => {
            button.setAttribute('role', 'menuitem');
            button.tabIndex = -1;
          });
        });
      ProjectInboxView.mount(
        root.querySelector<HTMLElement>('[data-project-inbox]')!,
        ProjectScope.key(project),
        window.magicPointerDashboard.resources,
      );
      if (focusedMenu >= 0) {
        const trigger = root
          .querySelectorAll<HTMLElement>('.mp-project-menu summary')
          .item(focusedMenu);
        trigger?.focus({preventScroll: true});
      }
    }

    function syncSubmitState(): void {
      const form = root.querySelector<HTMLFormElement>('.mp-project-compose');
      const submit = form?.querySelector<HTMLButtonElement>('[type="submit"]');
      if (form && submit) {
        submit.disabled = submitting || !chatDraft.trim();
        form.setAttribute('aria-busy', String(submitting));
      }
    }

    async function mutate(
      operation: () => Promise<MagicPointerProjectUpdate>,
    ): Promise<boolean> {
      if (saving) {
        return false;
      }
      saving = true;
      status('');
      root.setAttribute('aria-busy', 'true');
      try {
        const result = await operation();
        if (!result.ok || !result.project) {
          throw new Error(result.error || studioLabel('Could not save project. Try again.'));
        }
        project = result.project;
        options.onChanged(project);
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        status(message);
        const dialogError = root.querySelector<HTMLElement>(
          '[data-project-edit-error]',
        );
        if (dialogError) {
          dialogError.textContent = message;
        }
        return false;
      } finally {
        saving = false;
        root.removeAttribute('aria-busy');
      }
    }

    function save(patch: MagicPointerProjectPatch): Promise<boolean> {
      return mutate(() =>
        options.data.updateProject(ProjectScope.key(project), patch),
      );
    }

    function addTextContent(): void {
      const dialog = document.createElement('dialog');
      dialog.className = 'mp-project-editor mp-project-text-editor';
      dialog.innerHTML = `<header><h2>${studioLabel('Add text content')}</h2><button type="button" data-text-close aria-label="${studioLabel('Close')}">×</button></header><form>
        <label>${studioLabel('Title')}<input name="title" placeholder="${studioLabel('Name your content')}" required></label>
        <label>${studioLabel('Content')}<textarea name="content" rows="12" placeholder="${studioLabel('Type or paste in content...')}" required></textarea></label>
        <footer><button type="button" class="mp-project-button" data-text-close>${studioLabel('Cancel')}</button><button type="submit" class="mp-project-button is-primary">${studioLabel('Add Content')}</button></footer>
      </form>`;
      const title = dialog.querySelector<HTMLInputElement>('[name="title"]')!;
      const content =
        dialog.querySelector<HTMLTextAreaElement>('[name="content"]')!;
      title.value = textDraft.title;
      content.value = textDraft.content;
      const remember = () => {
        textDraft = {title: title.value, content: content.value};
        content.style.height = 'auto';
        content.style.height = `${content.scrollHeight}px`;
      };
      dialog.addEventListener('input', remember);
      dialog
        .querySelectorAll('[data-text-close]')
        .forEach(button =>
          button.addEventListener('click', () => dialog.close()),
        );
      dialog.addEventListener('close', () => dialog.remove(), {once: true});
      dialog.querySelector('form')!.addEventListener('submit', event => {
        event.preventDefault();
        event.stopPropagation();
        remember();
        if (!textDraft.title.trim() || !textDraft.content.trim() || saving) {
          return;
        }
        const submitted = {...textDraft};
        dialog.close();
        pendingTextTitle = submitted.title;
        const operation = mutate(() =>
          options.data.addProjectText(ProjectScope.key(project), submitted),
        );
        paint();
        void operation.then(saved => {
          pendingTextTitle = '';
          if (saved) {
            textDraft = {title: '', content: ''};
          }
          if (root.isConnected) {
            paint();
          }
        });
      });
      root.append(dialog);
      showDialog(dialog);
      title.focus();
      remember();
    }

    async function previewMaterial(
      reference: MagicPointerProjectMaterialRef,
    ): Promise<void> {
      const document =
        reference.kind === 'document'
          ? project.documents?.find(item => item.id === reference.documentId)
          : project.sharedFiles?.includes(reference.path)
            ? {name: fileName(reference.path)}
            : undefined;
      if (!document) {
        return;
      }
      const projectId = ProjectScope.key(project);
      const dialog = window.document.createElement('dialog');
      dialog.className = 'mp-project-editor mp-project-file-preview';
      dialog.innerHTML = `<header><h2>${escape(document.name)}</h2><button type="button" data-preview-close aria-label="${studioLabel('Close')}">×</button></header><div data-preview-body>${studioLabel('Loading file…')}</div><p class="mp-project-status" data-preview-error role="status"></p><footer><button type="button" class="mp-project-button" data-preview-open>${studioLabel('Open file')}</button><button type="button" class="mp-project-button" data-preview-close>${studioLabel('Close')}</button></footer>`;
      root.append(dialog);
      dialog
        .querySelectorAll('[data-preview-close]')
        .forEach(button =>
          button.addEventListener('click', () => dialog.close()),
        );
      dialog.addEventListener('close', () => dialog.remove(), {once: true});
      const error = dialog.querySelector<HTMLElement>('[data-preview-error]')!;
      dialog
        .querySelector('[data-preview-open]')!
        .addEventListener('click', () => {
          void options.data
            .openProjectMaterial(projectId, reference)
            .then(result => {
              error.textContent = result.error || '';
            })
            .catch(reason => {
              error.textContent = String(reason);
            });
        });
      showDialog(dialog);
      try {
        const result = await options.data.readProjectMaterial(
          projectId,
          reference,
        );
        if (!dialog.isConnected) {
          return;
        }
        const body = dialog.querySelector<HTMLElement>('[data-preview-body]')!;
        if (!result.ok || !result.kind) {
          body.textContent =
            studioLabel('This file cannot be previewed here. Open it in its application.');
          error.textContent = result.error || '';
          return;
        }
        dialog.classList.toggle(
          'is-media-preview',
          result.kind === 'image' || result.kind === 'pdf',
        );
        ProjectPreviewView.renderProjectPreview(
          body,
          result as MagicPointerProjectPreview,
        );
      } catch (reason) {
        dialog.querySelector<HTMLElement>('[data-preview-body]')!.textContent =
          studioLabel('Could not load this file. You can open it in its application.');
        error.textContent = String(reason);
      }
    }

    function edit(kind: 'details' | 'instructions'): void {
      const dialog = document.createElement('dialog');
      dialog.className = 'mp-project-editor';
      const instructions = kind === 'instructions';
      dialog.innerHTML = `<form>
        <header><h2>${instructions ? studioLabel('Project instructions') : studioLabel('Edit project details')}</h2><button type="button" data-project-editor-close aria-label="${studioLabel('Close')}">×</button></header>
        ${
          instructions
            ? `<p>${studioLabel('Applies to every new message in this project.')}</p><label>${studioLabel('Instructions')}<textarea name="instructions" rows="9" maxlength="12000" placeholder="${studioLabel('What should Learning harness know about this project?')}">${escape(project.instructions)}</textarea></label>`
            : `<label>${studioLabel('Name')}<input name="name" value="${escape(project.name)}" maxlength="120" required></label><label>${studioLabel('Description')}<textarea name="description" rows="4" maxlength="2000" placeholder="${studioLabel('What are you working on?')}">${escape(project.description)}</textarea></label>`
        }
        <p class="mp-project-status" data-project-edit-error role="status"></p>
        <footer><button type="button" class="mp-project-button" data-project-editor-close>${studioLabel('Cancel')}</button><button type="submit" class="mp-project-button is-primary">${studioLabel('Save')}</button></footer>
      </form>`;
      root.append(dialog);
      const close = () => dialog.close();
      dialog
        .querySelectorAll('[data-project-editor-close]')
        .forEach(button => button.addEventListener('click', close));
      dialog.addEventListener('close', () => dialog.remove(), {once: true});
      dialog.querySelector('form')!.addEventListener('submit', event => {
        event.preventDefault();
        event.stopPropagation();
        const form = event.currentTarget as HTMLFormElement;
        const values = new FormData(form);
        const patch: MagicPointerProjectPatch = instructions
          ? {instructions: String(values.get('instructions') || '')}
          : {
              name: String(values.get('name') || ''),
              description: String(values.get('description') || ''),
            };
        const submit =
          form.querySelector<HTMLButtonElement>('[type="submit"]')!;
        submit.disabled = true;
        void save(patch).then(saved => {
          submit.disabled = false;
          if (saved && root.isConnected) {
            close();
            paint();
            root
              .querySelector<HTMLElement>(`[data-project-action="${kind}"]`)
              ?.focus({preventScroll: true});
          }
        });
      });
      showDialog(dialog);
    }

    function confirmArchive(): void {
      const dialog = document.createElement('dialog');
      dialog.className = 'mp-project-editor mp-project-archive-dialog';
      dialog.innerHTML = `<form>
        <header><h2>${studioLabel('Archive project?')}</h2></header>
        <p>${escape(project.name)} · ${studioLabel('Your chats, instructions and files will be kept. You can restore this course later.')}</p>
        <p class="mp-project-status" data-project-edit-error role="status"></p>
        <footer><button type="button" class="mp-project-button" data-project-editor-close>${studioLabel('Cancel')}</button><button type="submit" class="mp-project-button is-primary">${studioLabel('Archive project')}</button></footer>
      </form>`;
      root.append(dialog);
      dialog
        .querySelector('[data-project-editor-close]')!
        .addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => dialog.remove(), {once: true});
      dialog.querySelector('form')!.addEventListener('submit', event => {
        event.preventDefault();
        event.stopPropagation();
        const submit =
          dialog.querySelector<HTMLButtonElement>('[type="submit"]')!;
        submit.disabled = true;
        void save({archived: true}).then(saved => {
          submit.disabled = false;
          if (saved && root.isConnected) {
            dialog.close();
            paint();
            options.onBack();
          }
        });
      });
      showDialog(dialog);
    }

    root.addEventListener('input', event => {
      const input = event.target as HTMLInputElement;
      if (input.matches('.mp-project-compose textarea')) {
        chatDraft = input.value;
        submissionError = '';
        status('');
        syncSubmitState();
        options.onDraftChange?.(chatDraft);
        return;
      }
      if (!input.matches('[data-project-chat-search]')) {
        return;
      }
      const query = input.value.trim().toLocaleLowerCase();
      let visible = 0;
      root
        .querySelectorAll<HTMLElement>('[data-project-chat-title]')
        .forEach(row => {
          row.hidden = !row.dataset
            .projectChatTitle!.toLocaleLowerCase()
            .includes(query);
          visible += Number(!row.hidden);
        });
      const empty = root.querySelector<HTMLElement>('[data-project-no-chats]')!;
      empty.hidden = visible > 0;
      empty.textContent = query
        ? 'No matching chats.'
        : studioLabel('Your project chats will appear here.');
    });

    root.addEventListener('submit', event => {
      const form = event.target as HTMLFormElement;
      if (!form.matches('.mp-project-compose')) {
        return;
      }
      event.preventDefault();
      if (submitting) {
        return;
      }
      const prompt = String(new FormData(form).get('prompt') || '').trim();
      if (prompt) {
        submitting = true;
        syncSubmitState();
        options.onSubmit(prompt);
        chatDraft = '';
        form.querySelector<HTMLTextAreaElement>('textarea')!.value = '';
        options.onDraftChange?.('');
      }
    });

    root.addEventListener('keydown', event => {
      const input = event.target as HTMLElement;
      const menu = input.closest<HTMLDetailsElement>('.mp-project-menu');
      if (menu && !event.isComposing && !event.defaultPrevented) {
        const trigger = menu.querySelector('summary')!;
        const rows = [
          ...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
        ];
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          root
            .querySelectorAll<HTMLDetailsElement>('.mp-project-menu[open]')
            .forEach(other => {
              if (other !== menu) {
                other.open = false;
              }
            });
          menu.open = true;
          const index = rows.indexOf(
            input.closest('button') as HTMLButtonElement,
          );
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? rows.length - 1
                : index === -1
                  ? event.key === 'ArrowDown'
                    ? 0
                    : rows.length - 1
                  : (index +
                      (event.key === 'ArrowDown' ? 1 : -1) +
                      rows.length) %
                    rows.length;
          rows[next]?.focus();
          return;
        }
        if (menu.open && (event.key === 'Escape' || event.key === 'Tab')) {
          menu.open = false;
          trigger.focus({preventScroll: true});
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
          }
          return;
        }
      }
      if (
        input.matches('.mp-project-compose textarea') &&
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.isComposing &&
        event.keyCode !== 229
      ) {
        event.preventDefault();
        input.closest('form')?.requestSubmit();
      }
    });

    root.addEventListener('click', event => {
      const target = event.target as Element;
      const trigger = target.closest<HTMLElement>('.mp-project-menu > summary');
      const menu = target.closest<HTMLDetailsElement>('.mp-project-menu');
      if (trigger && menu) {
        root
          .querySelectorAll<HTMLDetailsElement>('.mp-project-menu[open]')
          .forEach(other => {
            if (other !== menu) {
              other.open = false;
            }
          });
        if (event.detail === 0) {
          queueMicrotask(() => {
            if (menu.open) {
              menu.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
            }
          });
        }
      } else if (menu) {
        menu.open = false;
        menu
          .querySelector<HTMLElement>('summary')
          ?.focus({preventScroll: true});
      }
      const button = (event.target as Element).closest<HTMLButtonElement>(
        '[data-project-action]',
      );
      if (!button || saving) {
        return;
      }
      const key = button.dataset.projectAction;
      if (key === 'main') {
        button.disabled = true;
        void options.onOpenMain().catch(reason => status(String(reason))).finally(() => {
          button.disabled = false;
        });
      } else if (key === 'vault' || key === 'resources' || key === 'files-panel') {
        options.onPanel(key === 'files-panel' ? 'files' : key);
      } else if (key === 'back') {
        options.onBack();
      } else if (key === 'star' || key === 'restore') {
        const patch =
          key === 'star' ? {starred: !project.starred} : {archived: false};
        void save(patch).then(saved => {
          if (saved && root.isConnected) {
            paint();
          }
        });
      } else if (key === 'archive') {
        confirmArchive();
      } else if (key === 'details' || key === 'instructions') {
        edit(key);
      } else if (key === 'add-text') {
        button.closest('details')?.removeAttribute('open');
        addTextContent();
      } else if (key === 'files' || key === 'link-files') {
        button.disabled = true;
        void options.data
          .pickProjectFiles(project.root)
          .then(async result => {
            if (result.canceled) {
              return;
            }
            if (!result.ok) {
              status(result.error || 'Could not add files. Try again.');
              return;
            }
            const saved =
              key === 'files'
                ? await mutate(() =>
                    options.data.addProjectDocuments(
                      ProjectScope.key(project),
                      result.paths || [],
                    ),
                  )
                : await save({
                    sharedFiles: [
                      ...new Set([
                        ...(project.sharedFiles || []),
                        ...(result.paths || []),
                      ]),
                    ],
                  });
            if (saved && root.isConnected) {
              paint();
            }
          })
          .catch(error => status(String(error)))
          .finally(() => {
            button.disabled = false;
          });
      } else if (key === 'preview-file') {
        void previewMaterial({
          kind: 'document',
          documentId: button.dataset.documentId || '',
        });
      } else if (key === 'preview-linked') {
        const file = project.sharedFiles?.[Number(button.dataset.fileIndex)];
        if (file) {
          void previewMaterial({kind: 'linked', path: file});
        }
      } else if (key === 'remove-document') {
        void mutate(() =>
          options.data.removeProjectDocument(
            ProjectScope.key(project),
            button.dataset.documentId || '',
          ),
        ).then(saved => {
          if (saved && root.isConnected) {
            paint();
          }
        });
      } else if (key === 'remove-file') {
        const index = Number(button.dataset.fileIndex);
        void save({
          sharedFiles:
            project.sharedFiles?.filter((_, position) => position !== index) ||
            [],
        }).then(saved => {
          if (saved && root.isConnected) {
            paint();
          }
        });
      } else if (key === 'folder') {
        void options.data
          .openProjectPath(project.root, '')
          .then(result => {
            if (!result.ok) {
              status(result.error || 'Could not open folder.');
            }
          })
          .catch(error => status(String(error)));
      }
    });
    root.addEventListener(
      'toggle',
      event => {
        const menu = event.target;
        if (
          menu instanceof HTMLDetailsElement &&
          menu.matches('.mp-project-menu')
        ) {
          menu
            .querySelector('summary')
            ?.setAttribute('aria-expanded', String(menu.open));
        }
      },
      true,
    );
    paint();
  }

  globalThis.ProjectWorkspace = {mount, create};
})();
