'use client';

import { useRef } from 'react';
import type { ProductSizes } from '../../../lib/api-types';
import type { LoadErrorKind } from '../../../lib/load-error';
import { LoadErrorBanner } from '../../../components/LoadErrorBanner';
import { PortionsList } from './PortionsList';
import { SizesGrid } from './SizesGrid';

/** A read of the page that got no sizes. A new object for each read, so a second failure is told from the first. */
export interface NotRead {
  kind: LoadErrorKind;
}

/**
 * Review, 29 Dec 2026 — the page is read again each time the person comes back to the app. A read that fails keeps the screen that is
 * open, with what is typed in it; the error page is for a first read. The kind of screen is chosen once: `counted` is undefined when
 * `/me` did not answer, and Portions must not become the grid for that.
 */
export function SizesScreen({ sizes, counted, notRead }: { sizes?: ProductSizes; counted?: boolean; notRead?: NotRead }) {
  const last = useRef(sizes);
  if (sizes) last.current = sizes;
  const shown = last.current;
  const chosen = useRef<{ counted: boolean; portions: boolean } | null>(null);
  if (!shown) return <LoadErrorBanner kind={notRead?.kind ?? 'down'} />;
  // A business that does not count gets the simple portions list (owner, 2026-11-23). A dish that somehow has a second option
  // (a colour) keeps the grid, which is the only screen that can show it.
  chosen.current ??= { counted: counted ?? true, portions: counted === false && shown.axes.length <= 1 };
  return chosen.current.portions && shown.axes.length <= 1 ? (
    <PortionsList sizes={shown} notRead={notRead} />
  ) : (
    <SizesGrid sizes={shown} counted={chosen.current.counted} notRead={notRead} />
  );
}
