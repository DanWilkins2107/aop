// A sample extension, used in tests. Each place an extension can add to gets an example here as it lands.

import type { ComponentType } from "react";

type ErrorNoticeProps = { error: unknown };

/** Wraps AOP's error notice with a hint under it. */
function ErrorNoticeWithHint({ Original, ...props }: ErrorNoticeProps & { Original: ComponentType<ErrorNoticeProps> }) {
  return (
    <div className="sample-extension">
      <Original {...props} />
      <p>Still failing? Restart AOP.</p>
    </div>
  );
}

export default [{ id: "aop.common.ErrorNotice", version: 1, component: ErrorNoticeWithHint }];
