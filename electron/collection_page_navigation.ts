/** Collection can read the document while large assets are still loading. */
export async function loadCollectionDocument(
  contents: Electron.WebContents,
  url: string,
  timeoutMs = 30000,
): Promise<void> {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let ready: () => void = () => undefined;
  try {
    const documentReady = new Promise<void>(resolve => {
      ready = resolve;
      contents.once('dom-ready', ready);
    });
    await Promise.race([
      documentReady,
      contents.loadURL(url),
      new Promise<never>((_resolve, reject) => {
        deadline = setTimeout(() => {
          reject(new Error('The page did not become readable within 30 seconds. The original link is retained.'));
          contents.stop();
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(deadline);
    contents.removeListener('dom-ready', ready);
  }
}

export async function readCollectionDocument<T>(
  contents: Electron.WebContents,
  script: string,
): Promise<T> {
  return (await contents.mainFrame.executeJavaScript(script)) as T;
}
