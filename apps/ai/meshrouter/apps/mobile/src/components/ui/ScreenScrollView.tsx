import { createContext, use, useRef, type ComponentProps } from "react";
import { Platform, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import {
  useWorkspaceTitleScroll,
  WorkspacePageTitle,
  type TitledWorkspaceTab,
} from "../../features/layout/workspace/WorkspacePageTitle";
import { cn } from "../../lib/cn";
import { NativeScrollView as ScrollView } from "../../native/NativeScrollViewMarker";
import { useContentTopInset } from "./useBarInset";

export const ScreenScrollViewBottomInset = createContext(0);
/**
 * The screen's surface class. UIKit's scroll-edge material under the header takes the scroll
 * view's own color; a clear scroll view gets the system's near-white bar over the screen's surface.
 */
export const ScreenScrollViewSurface = createContext<string | undefined>(undefined);

/**
 * The phone tab whose page this is. The scroll view then starts with the tab's large title and
 * tells the header when it has scrolled away. Null in every other layout and in nested pages.
 */
export const ScreenScrollViewPageTitle = createContext<{
  readonly tab: TitledWorkspaceTab;
  /** Null while the page has no large title, as in search. */
  readonly title: string | null;
  /** The space the page puts between its parts, which the title leaves out. */
  readonly gap: number;
} | null>(null);
/** What a tab's page pads its content with, at the sides and on top. */
const PAGE_PADDING = 16;

export function ScreenScrollView(props: ComponentProps<typeof ScrollView>) {
  const page = use(ScreenScrollViewPageTitle);
  const topInset = useContentTopInset();
  const offset = useRef(0);
  const reportTitleScroll = useWorkspaceTitleScroll(
    page?.tab ?? null,
    page !== null && page.title !== null,
    () => offset.current,
  );
  const bottomInset = use(ScreenScrollViewBottomInset);
  const surface = use(ScreenScrollViewSurface);
  return (
    <ScrollView
      {...props}
      {...(page === null
        ? undefined
        : {
            scrollEventThrottle: 16,
            onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
              props.onScroll?.(event);
              offset.current = event.nativeEvent.contentOffset.y + topInset;
              reportTitleScroll(offset.current);
            },
          })}
      // iOS renders the refresh control as the first child; an empty slot keeps the content
      // from remounting (and interrupting native animations) when a screen toggles refresh.
      refreshControl={
        Platform.OS === "ios" ? (props.refreshControl ?? <></>) : props.refreshControl
      }
      className={Platform.OS === "ios" && surface ? cn(surface, props.className) : props.className}
      contentInset={
        Platform.OS === "ios" && bottomInset > 0
          ? { ...props.contentInset, bottom: (props.contentInset?.bottom ?? 0) + bottomInset }
          : props.contentInset
      }
      contentContainerStyle={[
        props.contentContainerStyle,
        Platform.OS === "android" && {
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
        },
      ]}
    >
      {page === null ? (
        props.children
      ) : (
        <ScreenScrollViewPageTitle value={null}>
          {page.title === null ? null : (
            // The title keeps its own distance from the screen's edges, the same on every tab.
            <View
              style={{
                marginHorizontal: -PAGE_PADDING,
                marginTop: -PAGE_PADDING,
                marginBottom: -page.gap,
              }}
            >
              <WorkspacePageTitle title={page.title} />
            </View>
          )}
          {props.children}
        </ScreenScrollViewPageTitle>
      )}
    </ScrollView>
  );
}
