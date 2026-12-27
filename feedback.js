// The teacher's comments, kept in this browser. They stay here until the teacher sends them,
// so closing the page loses nothing, and afterwards as the teacher's own copy.
//
// A comment is { id, session, snippet, kind, text, blob, created, sent }.

let opening;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('encore', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('comments', { keyPath: 'id' }).createIndex('session', 'session');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

/** Do `work` on the store, and wait until it's safely on the disk. */
async function on(mode, work) {
  const change = (await open()).transaction('comments', mode);
  const request = work(change.objectStore('comments'));
  return new Promise((resolve, reject) => {
    change.oncomplete = () => resolve(request?.result);
    change.onabort = change.onerror = () => reject(change.error);
  });
}

/** This browser's comments on a session, oldest first. */
export async function load(session) {
  try {
    return (await on('readonly', (store) => store.index('session').getAll(session))).sort((a, b) => a.created - b.created);
  } catch (error) {
    console.warn('Comments can’t be kept in this browser:', error); // they still work until the page closes
    return [];
  }
}

/** Keep these comments, all or none. Says whether it worked: some browsers forbid it, or are full. */
export async function keep(...comments) {
  try {
    await on('readwrite', (store) => { for (const comment of comments) store.put(comment); });
    return true;
  } catch (error) {
    console.warn('Comments can’t be kept in this browser:', error);
    return false;
  }
}

export const drop = (id) => on('readwrite', (store) => { store.delete(id); }).catch(() => {});
