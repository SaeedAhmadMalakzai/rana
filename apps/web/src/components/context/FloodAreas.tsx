// UNOSAT flood and mudflow areas for an emergency (design/NEW_SCREENS.md "Flood areas", 2026-11-21).
// Server component. Names the source, image dates and the CC BY-SA licence on the page.
import type { FloodExtent } from '@/lib/api/types';
import { FLOOD_KIND_LABEL, fmtKm2 } from '@/lib/floods';
import { fmtDate, joinWords } from '@/lib/format';
import { safeHttp } from './ContextParts';
import styles from './Context.module.css';

export function FloodAreasSection({ extents }: { extents: FloodExtent[] }) {
  const url = safeHttp(extents[0]?.url ?? null);
  const source = extents[0]?.source ?? 'UNITAR-UNOSAT';
  const licence = extents[0]?.licence ?? 'CC BY-SA';
  return (
    <section className="section" id="flood-areas" aria-labelledby="flood-areas-h">
      <div className="section-head">
        <h2 id="flood-areas-h" className="h2">
          Flood and mudflow areas (UNOSAT)
        </h2>
        <span className="caption">
          {extents.length} {extents.length === 1 ? 'layer' : 'layers'} · water and mud seen on satellite images
        </span>
      </div>
      <div className="table-scroll" style={{ borderTop: 0 }} tabIndex={0} role="region" aria-label="Flood and mudflow areas, scrolls sideways">
        <table className={styles.figTable}>
          <thead>
            <tr>
              <th scope="col">Image</th>
              <th scope="col">Place</th>
              <th scope="col">Seen</th>
              <th scope="col">Satellite</th>
              <th scope="col" className="num">
                Area, km²
              </th>
              <th scope="col" className="num">
                Image covered, km²
              </th>
            </tr>
          </thead>
          <tbody>
            {extents.map((f) => (
              <tr key={f.layer}>
                <td className="mono">{fmtDate(f.imageOn)}</td>
                <th scope="row">
                  {f.place}
                  <span className={styles.placeSub}>
                    {joinWords(f.districts.map((d) => d.name))}
                  </span>
                </th>
                <td>{FLOOD_KIND_LABEL[f.kind]}</td>
                <td>{f.sensor}</td>
                <td className="num">{fmtKm2(f.areaKm2)}</td>
                <td className="num">{f.analysedKm2 === null ? <span className={styles.zero}>not published</span> : fmtKm2(f.analysedKm2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">
        Each row is one satellite image of one place, mapped by{' '}
        {url ? (
          <a href={url} rel="noopener noreferrer" target="_blank">
            {source}
          </a>
        ) : (
          source
        )}{' '}
        (event {extents[0]?.eventCode}). Layers of the same place on different days overlap: do not add them up. Areas are
        UNOSAT&apos;s own; the outlines on the map are simplified for drawing. Only the places UNOSAT mapped are shown, not every
        flooded area. Licence: {licence}.
      </p>
    </section>
  );
}
