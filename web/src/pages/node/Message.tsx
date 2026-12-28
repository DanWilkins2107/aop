import type { MessageRow } from "../../../../src/shared/nodes/types.js";
import { Markdown } from "../../components/Markdown.js";
import { extendable } from "../../extendable/extendable.js";
import { humanize, timeAgo } from "../../lib/format.js";
import { branchName } from "../../lib/subflow.js";

/** One message in a node's list. `targeted` is when the page's address points at it. */
export const Message = extendable("aop.node.Message", 1, function Message({ message, targeted }: { message: MessageRow; targeted: boolean }) {
  return (
    <article id={`m-${message.id}`} className={`message message-${message.author}${targeted ? " message-target" : ""}`}>
      <div className="message-meta">
        <span className="message-author">{message.command === null ? humanize(message.author) : `Command ${message.command}`}</span>
        {message.branch !== null ? (
          <span className="message-branch" title={`Branch ${message.branch}`}>
            {humanize(branchName(message.branch))}
          </span>
        ) : null}
        <span className="message-context" title={message.created_at}>
          {timeAgo(message.created_at)}
        </span>
      </div>
      <div className="message-body">
        <Markdown source={message.body} />
      </div>
    </article>
  );
});
