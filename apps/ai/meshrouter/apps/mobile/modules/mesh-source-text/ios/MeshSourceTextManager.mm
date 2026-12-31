#import <React/RCTUIManager.h>
#import <React/RCTViewManager.h>

@interface MeshSourceTextManager : RCTViewManager
@end

@implementation MeshSourceTextManager

RCT_EXPORT_MODULE(MeshSourceText)

- (UIView *)view {
  return [[UIView alloc] init];
}

@end

@interface MeshSourceTextRunManager : RCTViewManager
@end

@implementation MeshSourceTextRunManager

RCT_EXPORT_MODULE(MeshSourceTextRun)

- (UIView *)view {
  return nil;
}

@end
