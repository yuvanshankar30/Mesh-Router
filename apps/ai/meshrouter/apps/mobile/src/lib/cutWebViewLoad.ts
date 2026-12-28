/** Where one web view is in its load. */
export interface CutLoad {
  timer: ReturnType<typeof setTimeout> | undefined;
  // A frame that a finished page adds later ends its progress without a load end too.
  finished: boolean;
}

export const newCutLoad = (): CutLoad => ({ timer: undefined, finished: false });

export function clearCutLoad(load: CutLoad) {
  clearTimeout(load.timer);
  load.timer = undefined;
}

export function startCutLoad(load: CutLoad) {
  clearCutLoad(load);
  load.finished = false;
}

/** Progress that ends without a load end within a second means the download was cut. */
export function progressCutLoad(
  load: CutLoad,
  event: { readonly progress: number; readonly url: string },
  onCut: (url: string) => void,
) {
  if (load.finished || event.progress < 1) return;
  clearCutLoad(load);
  load.timer = setTimeout(() => onCut(event.url), 1_000);
}

/** A page that changes its own address ends a load as well, before its progress has ended. */
export function endCutLoad(load: CutLoad, event: { readonly loading: boolean }) {
  if (load.timer === undefined && event.loading) return;
  clearCutLoad(load);
  load.finished = true;
}
