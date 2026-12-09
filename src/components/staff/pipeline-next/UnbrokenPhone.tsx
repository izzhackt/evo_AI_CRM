import { Fragment } from "react";

import { splitPhones } from "@/components/staff/pipeline-next/split-phones";

/** Текст, в котором номер телефона («+996 ••• 25 62 82») не переносится посреди цифр: перенос возможен только перед «+». */
export function UnbrokenPhone({ text }: Readonly<{ text: string }>) {
  return (
    <>
      {splitPhones(text).map((part, index) => (
        <Fragment key={index}>
          {part.phone ? <span className="whitespace-nowrap">{part.text}</span> : part.text}
        </Fragment>
      ))}
    </>
  );
}
