// A Web Lock serializes callbacks but separate browser processes can still
// read stale localStorage values. Read, edit and replace the whole workspace
// inside a single IndexedDB transaction, including on the very first save.
const database = "aegis-horizon-studio";
const table = "workspaces";

function connect() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error("Studio storage did not open"));
    }, 5000);
    request.onupgradeneeded = () => request.result.createObjectStore(table);
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      if (expired) return db.close();
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

function transact(db, edit) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(table, edit ? "readwrite" : "readonly");
    const store = tx.objectStore(table);
    const request = store.get("current");
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? new Error("Studio storage write aborted"));
    request.onsuccess = () => {
      try {
        // Keep the edit synchronous so the write is queued before auto-commit.
        result = edit ? edit(request.result) : request.result;
        if (edit) store.put(result, "current");
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
  });
}

export async function openStudioStore(onChange) {
  const db = await connect();
  // Notifications carry no portfolio data. Always read the committed version
  // so a delayed notification cannot restore a deleted snapshot.
  let channel;
  try {
    channel = new BroadcastChannel(database);
    channel.onmessage = onChange;
  } catch {
    // Tabs also refresh when they become visible, even without a channel.
  }
  return {
    read: () => transact(db),
    async update(edit) {
      const saved = await transact(db, edit);
      try { channel?.postMessage("changed"); } catch { /* The save already committed. */ }
      return saved;
    }
  };
}
