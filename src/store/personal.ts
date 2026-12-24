/**
 * 自分だけの印（ピン留め・見守り）。ログインが無いので、この端末のブラウザにだけ覚える。
 * localStorage に置き、別のタブで変えた分もすぐ反映する。
 */
export type PersonalSet = {
  has(id: string): boolean;
  ids(): string[];
  set(id: string, on: boolean): void;
  /** まだ一度も保存していなければ、最初の中身を入れる */
  seed(ids: string[]): void;
};

export function personalSet(key: string, onChange: () => void): PersonalSet {
  let ids = new Set<string>();
  const load = () => {
    try {
      ids = new Set(JSON.parse(localStorage.getItem(key) ?? "[]") as string[]);
    } catch {
      /* 使えない環境ではメモリだけ */
    }
  };
  const save = () => {
    try {
      localStorage.setItem(key, JSON.stringify([...ids]));
    } catch {
      /* noop */
    }
  };
  load();
  addEventListener("storage", (e) => {
    if (e.key !== key) return;
    load();
    onChange();
  });
  return {
    has: (id) => ids.has(id),
    ids: () => [...ids],
    set(id, on) {
      load(); // 別のタブの変更を消さないよう、読み直してから書く
      if (on) ids.add(id);
      else ids.delete(id);
      save();
      onChange();
    },
    seed(first) {
      try {
        if (localStorage.getItem(key) !== null) return;
      } catch {
        return;
      }
      ids = new Set(first);
      save();
    },
  };
}

export type PersonalValue<T> = {
  /** 起動時に読む。まだ一度も保存していなければ first を入れる */
  open(first: T): T;
  /** 今の値から次の値を作って保存する */
  update(next: (now: T) => T): T;
};

/**
 * 自分だけの記録（書いたページ・最近開いた・お知らせ）。印と同じく localStorage に置き、別のタブと分け合う。
 * タブごとに覚えて丸ごと書くと、後から書いたタブが、ほかのタブの分を消してしまう
 */
export function personalValue<T>(key: string, empty: T, onChange: (v: T) => void): PersonalValue<T> {
  let value = empty;
  const load = () => {
    try {
      const saved = localStorage.getItem(key);
      if (saved === null) return false;
      value = JSON.parse(saved) as T;
      return true;
    } catch {
      return false; // 使えない環境ではメモリだけ
    }
  };
  const save = () => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* noop */
    }
  };
  addEventListener("storage", (e) => {
    if (e.key === key && load()) onChange(value);
  });
  return {
    open(first) {
      if (!load()) {
        value = first;
        save();
      }
      return value;
    },
    update(next) {
      load(); // 別のタブの変更を消さないよう、読み直してから書く
      value = next(value);
      save();
      return value;
    },
  };
}
