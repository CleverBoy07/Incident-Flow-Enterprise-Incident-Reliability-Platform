export default function Pagination({
  page,
  limit,
  total,
  onPage
}: {
  page: number;
  limit: number;
  total?: number;
  onPage: (page: number) => void;
}) {
  const knownTotal = typeof total === 'number';
  const maxPage = knownTotal ? Math.max(1, Math.ceil(total! / limit)) : undefined;
  return (
    <div className="pagination">
      <span>
        Page {page}
        {maxPage ? ` of ${maxPage}` : ''}
        {knownTotal ? ` · ${total} total` : ''}
      </span>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        <button
          className="btn btn-secondary btn-sm"
          disabled={maxPage ? page >= maxPage : false}
          onClick={() => onPage(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}
