import {
  allmcpsFacts,
  COMPETITORS,
  type CompetitorKey,
  type DirectoryNumbers,
  FACT_ROW_LABELS,
  FACT_ROWS,
  FACTS_CHECKED_LABEL,
} from '@/lib/directoryAlternatives';

/**
 * The fact table on the directory alternatives pages: AllMCPs (live numbers)
 * next to the competitors, each column linked to the page its facts came
 * from. Counts are each site's own and not comparable one to one.
 */
export function DirectoryComparisonTable({
  competitors,
  numbers,
}: {
  competitors: CompetitorKey[];
  numbers: DirectoryNumbers;
}) {
  const ours = allmcpsFacts(numbers);
  return (
    <>
      <table>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Fact</span>
            </th>
            {competitors.map((key) => (
              <th key={key} scope="col">
                <a
                  href={COMPETITORS[key].url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {COMPETITORS[key].name}
                </a>
              </th>
            ))}
            <th scope="col">AllMCPs</th>
          </tr>
        </thead>
        <tbody>
          {FACT_ROWS.map((row) => (
            <tr key={row}>
              <th scope="row">{FACT_ROW_LABELS[row]}</th>
              {competitors.map((key) => (
                <td key={key}>{COMPETITORS[key].facts[row]}</td>
              ))}
              <td>{ours[row]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        <small>
          Competitor facts are what each site said about itself on{' '}
          {FACTS_CHECKED_LABEL} (sources:{' '}
          {competitors.map((key, i) => (
            <span key={key}>
              {i > 0 ? ', ' : ''}
              <a
                href={COMPETITORS[key].source}
                target="_blank"
                rel="noopener noreferrer"
              >
                {COMPETITORS[key].name}
              </a>
              {COMPETITORS[key].checked
                ? `, checked ${COMPETITORS[key].checked}`
                : ''}
            </span>
          ))}
          ). AllMCPs figures are live; the method is on{' '}
          <a href="/trust">/trust</a>. Each site counts servers differently
          (duplicates, forks, removed projects), so the counts are not directly
          comparable.
        </small>
      </p>
    </>
  );
}
