#import "MeshSourceTextRun.h"
#import <React/RCTFabricComponentsPlugins.h>
#import "MeshSourceTextRunComponentDescriptor.h"
#import <react/renderer/components/MeshSourceTextSpec/Props.h>
#import <react/renderer/components/MeshSourceTextSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

@interface MeshSourceTextRun () <RCTMeshSourceTextRunViewProtocol>

@end

@implementation MeshSourceTextRun {
  NSString *_text;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<
      MeshSourceTextRunComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps =
        std::make_shared<const MeshSourceTextRunProps>();
    _props = defaultProps;
  }
  return self;
}

- (void)updateProps:(Props::Shared const &)props
           oldProps:(Props::Shared const &)oldProps {
  const auto &oldViewProps =
      *std::static_pointer_cast<MeshSourceTextRunProps const>(_props);
  const auto &newViewProps =
      *std::static_pointer_cast<MeshSourceTextRunProps const>(props);

  if (newViewProps.text != oldViewProps.text) {
    NSString *text = [NSString stringWithUTF8String:newViewProps.text.c_str()];
    _text = text;
  }

  [super updateProps:props oldProps:oldProps];
}

+ (BOOL)shouldBeRecycled {
  return NO;
}

Class<RCTComponentViewProtocol> MeshSourceTextRunCls(void) {
  return MeshSourceTextRun.class;
}

@end
