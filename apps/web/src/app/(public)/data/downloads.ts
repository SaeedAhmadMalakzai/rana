// Table state of the downloads list on /data (22 Nov 2026): ?dq=&dsort=&ddir=. Shared by the page
// (server) and DownloadsTable (browser), so it lives outside the client component.
import type { TableOptions } from '@/lib/table';

export const DOWNLOADS_TABLE: TableOptions = {
  sorts: { order: 'asc', name: 'asc', rows: 'desc', updated: 'desc' },
  defaultSort: 'order',
  pageSize: 100,
  scopeParam: 'kind',
  prefix: 'd',
};
