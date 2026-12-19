type DirtyPredicate = () => boolean;

const dirtyGuards = new Set<DirtyPredicate>();

export function registerDirtyFormGuard(isDirty: DirtyPredicate): () => void {
  dirtyGuards.add(isDirty);
  return () => {
    dirtyGuards.delete(isDirty);
  };
}

export function hasDirtyForm(): boolean {
  for (const guard of dirtyGuards) {
    if (guard()) return true;
  }
  return false;
}

export function resetDirtyForms(): void {
  dirtyGuards.clear();
}

function readFieldValues(root: HTMLElement): string[] {
  const fields = root.querySelectorAll("input, textarea, select");
  return Array.from(fields).map((field) => {
    const el = field as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    const checked = el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : null;
    return `${el.value}${checked === null ? "" : `:${checked}`}`;
  });
}

export function registerSnapshotDirtyGuard(getRoot: () => HTMLElement | null): () => void {
  let snapshot: string[] | null = null;
  const timer = setTimeout(() => {
    const root = getRoot();
    if (root) snapshot = readFieldValues(root);
  }, 0);
  const unregister = registerDirtyFormGuard(() => {
    const root = getRoot();
    if (!root) return false;
    const current = readFieldValues(root);
    if (snapshot === null) {
      snapshot = current;
      return false;
    }
    return current.length !== snapshot.length || current.some((v, i) => v !== snapshot![i]);
  });
  return () => {
    clearTimeout(timer);
    unregister();
  };
}
