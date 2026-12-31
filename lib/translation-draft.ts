// Keep a selected file on this device while the visitor signs in or views plans.
// Drafts are scoped to this tab and removed on restore. Expired drafts are
// cleaned up the next time this feature is used.
const TAB_KEY = "subtitle_translation_draft_tab";
const TTL = 30 * 60_000;

type Draft = { id: string; file: File; language: string; created: number };

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("subtitle-translation-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction<T>(action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("drafts", "readwrite");
    const request = action(tx.objectStore("drafts"));
    tx.oncomplete = () => { db.close(); resolve(request.result); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  });
}

async function pruneDrafts(): Promise<void> {
  await transaction(store => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (Date.now() - (cursor.value as Draft).created >= TTL) cursor.delete();
      cursor.continue();
    };
    return request;
  });
}

export async function saveTranslationDraft(file: File, language: string): Promise<boolean> {
  try {
    await pruneDrafts();
    let id = sessionStorage.getItem(TAB_KEY);
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem(TAB_KEY, id);
    }
    await transaction(store => store.put({ id, file, language, created: Date.now() } satisfies Draft));
    return true;
  } catch { return false; }
}

export async function takeTranslationDraft(): Promise<Draft | null> {
  try {
    await pruneDrafts();
    const id = sessionStorage.getItem(TAB_KEY);
    if (!id) return null;
    const draft = await transaction<Draft | undefined>(store => store.get(id));
    await transaction(store => store.delete(id));
    sessionStorage.removeItem(TAB_KEY);
    return draft && Date.now() - draft.created < TTL ? draft : null;
  } catch { return null; }
}
