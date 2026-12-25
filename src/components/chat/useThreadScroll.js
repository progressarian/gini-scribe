import { useEffect, useLayoutEffect, useRef } from "react";

const NEAR_EDGE = 60;

export default function useThreadScroll({ messages, hasOlder, fetchingOlder, onOlder }) {
  const ref = useRef(null);
  const heightBefore = useRef(0);
  const lastTail = useRef(null);
  const atEnd = useRef(true);
  const tail = messages[messages.length - 1]?.id ?? null;

  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || tail === null) return;
    if (tail !== lastTail.current) {
      box.scrollTop = box.scrollHeight;
      heightBefore.current = 0;
      atEnd.current = true;
    } else if (heightBefore.current > 0 && box.scrollHeight > heightBefore.current) {
      box.scrollTop = box.scrollHeight - heightBefore.current;
      heightBefore.current = 0;
    }
    lastTail.current = tail;
  }, [messages.length, tail]);

  const keepAtEnd = () => {
    if (ref.current && atEnd.current) ref.current.scrollTop = ref.current.scrollHeight;
  };

  useEffect(() => {
    const observer = new ResizeObserver(keepAtEnd);
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  const loadOlder = () => {
    if (!hasOlder || fetchingOlder) return;
    heightBefore.current = ref.current?.scrollHeight ?? 0;
    onOlder();
  };
  const onScroll = ({ currentTarget: box }) => {
    atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_EDGE;
    if (box.scrollTop < NEAR_EDGE) loadOlder();
  };

  return { ref, onScroll, loadOlder, keepAtEnd };
}
