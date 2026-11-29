"use client";

import { useEffect } from "react";

type Props = {
  kind: "open" | "close";
  onDone: () => void;
};

/**
 * Light anime "cut" transition. Only transform + opacity are animated (GPU friendly),
 * so it stays smooth on budget phones. Plays when a notebook page opens or closes.
 */
export default function AnimeFx({ kind, onDone }: Props) {
  useEffect(() => {
    const timer = setTimeout(onDone, kind === "open" ? 340 : 300);
    return () => clearTimeout(timer);
  }, [kind, onDone]);

  return (
    <div className="pointer-events-auto absolute inset-0 z-[85] overflow-hidden" aria-hidden="true">
      <div className="fx2-bg absolute inset-0" />
      <div className="fx2-rays absolute inset-[-50%]" />
      <div className="fx2-slash fx2-slash-1 absolute" />
      <div className="fx2-slash fx2-slash-2 absolute" />
      <div className="fx2-flash absolute inset-0 bg-white" />
    </div>
  );
}
