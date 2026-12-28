import {
  Platform,
  Text as RNText,
  TextInput as RNTextInput,
  useWindowDimensions,
  type TextInputInstance,
  type TextInputProps as RNTextInputProps,
  type TextProps as RNTextProps,
} from "react-native";

import { MAX_CONTROL_TEXT_SCALE, MAX_TEXT_SCALE, MOBILE_TEXT_CLASSES } from "../../lib/typography";

import { cn } from "../../lib/cn";

/** A native text view keeps the text size it was made with, so a size change remakes it. */
function useTextSizeKey(): number {
  return useWindowDimensions().fontScale;
}

export type AppTextProps = RNTextProps & {
  readonly className?: string;
  readonly textRole?: keyof typeof MOBILE_TEXT_CLASSES;
};

export function AppText({ className, textRole, ...props }: AppTextProps) {
  const textSizeKey = useTextSizeKey();
  return (
    <RNText
      key={textSizeKey}
      maxFontSizeMultiplier={MAX_TEXT_SCALE}
      className={cn(
        "font-sans text-foreground",
        textRole && MOBILE_TEXT_CLASSES[textRole],
        className,
      )}
      selectionColorClassName={Platform.OS === "android" ? "accent-focus/32" : undefined}
      {...props}
    />
  );
}

/** Text in a pill, chip or toolbar. */
export function ControlText(props: AppTextProps) {
  return <AppText maxFontSizeMultiplier={MAX_CONTROL_TEXT_SCALE} {...props} />;
}

/** An input without its box, for one inside a list row. */
export const PLAIN_INPUT_CLASS_NAME = "min-h-0 rounded-none border-0 bg-transparent p-0";

/**
 * iOS sets a single-line input's text at the bottom of its line height, below a label beside it.
 * Without one it centers.
 */
export const PLAIN_INPUT_LINE_STYLE = Platform.OS === "ios" ? { lineHeight: undefined } : undefined;

export type AppTextInputProps = Omit<RNTextInputProps, "placeholderTextColor"> & {
  readonly className?: string;
  readonly ref?: React.Ref<TextInputInstance>;
};

export function AppTextInput({ className, ref, ...props }: AppTextInputProps) {
  return (
    <RNTextInput
      maxFontSizeMultiplier={MAX_TEXT_SCALE}
      ref={ref}
      className={cn(
        "min-h-13.5 rounded-2xl border border-input-border bg-input px-3.5 py-3 font-sans text-base text-foreground",
        className,
      )}
      placeholderTextColorClassName="accent-placeholder"
      selectionColorClassName={"accent-focus/32"}
      cursorColorClassName={"accent-focus"}
      selectionHandleColorClassName={Platform.OS === "android" ? "accent-focus" : undefined}
      {...props}
    />
  );
}
