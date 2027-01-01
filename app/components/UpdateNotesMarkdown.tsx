import { TextView, type TextViewClasses } from "nsh/base";

const UPDATE_NOTES_MARKDOWN_CLASSES: TextViewClasses = {
  root: "text-[12px] leading-[1.5] text-muted-foreground gap-1.5",
  paragraph: "text-[12px] leading-[1.5] text-muted-foreground",
  heading1: "text-[13px] font-semibold text-foreground mt-1",
  heading2: "text-[13px] font-semibold text-foreground mt-1",
  heading3: "text-[12px] font-semibold text-foreground mt-0.5",
  code: "rounded-[4px] bg-muted/80 px-1 py-0.5 text-[11px] text-foreground",
  codeBlock: "rounded-[6px] border border-border bg-background/80 p-2 text-[11px] text-foreground",
  blockquote: "border-l-2 border-border pl-2.5 text-muted-foreground",
};

export interface UpdateNotesMarkdownProps {
  notes: () => string;
  testID?: string;
}

export function UpdateNotesMarkdown(props: UpdateNotesMarkdownProps) {
  return (
    <TextView
      testID={props.testID}
      markdown={props.notes()}
      options={{ preserveLineBreaks: true }}
      links="open"
      classes={UPDATE_NOTES_MARKDOWN_CLASSES}
    />
  );
}
