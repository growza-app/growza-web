import { useLocale } from 'next-intl';
import { useLabels } from '../components/LabelsProvider';
import { useAreas } from '../components/SessionProvider';
import { homeCopy } from './home-copy';

/** The menu where this business finds a bill of today, as its bar names it: Orders, or Sales in a salon. */
export function useSalesMenu(): string {
  const { nav } = homeCopy(useLocale() === 'hi' ? 'hi' : 'en', useLabels());
  return useAreas().shop ? nav.orders : nav.sales;
}
