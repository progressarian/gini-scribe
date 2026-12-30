import { useRereadBill } from "../../../queries/hooks/useBilling";

const LINE_GONE = "line_gone";

export function useGoneLine({ billId, onBill }) {
  const reread = useRereadBill();
  return async (error) => {
    if (error?.response?.data?.code !== LINE_GONE) return false;
    try {
      const latest = await reread.mutateAsync({ billId });
      onBill((current) =>
        current?.id === latest.id && latest.version >= current.version ? latest : current,
      );
      return true;
    } catch {
      return false;
    }
  };
}
