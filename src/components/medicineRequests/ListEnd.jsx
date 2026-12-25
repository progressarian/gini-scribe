import LoadingRows from "../giniflow/LoadingRows";
import useLoadMore from "../../hooks/useLoadMore";

export default function ListEnd({ query, shown, total, noun }) {
  const sentinel = useLoadMore(query);
  return (
    <>
      <div ref={sentinel} className="mreq-sentinel" />
      {query.isFetchingNextPage ? (
        <div className="lab-stage">
          <LoadingRows label={`Loading more ${noun}s`} rows={2} />
        </div>
      ) : null}
      <p className="mreq-foot">
        Showing {shown} of {total} {noun}
        {total === 1 ? "" : "s"}
        {query.isFetchNextPageError ? (
          <button type="button" className="mreq-btn" onClick={() => query.fetchNextPage()}>
            Could not load more. Try again
          </button>
        ) : null}
      </p>
    </>
  );
}
