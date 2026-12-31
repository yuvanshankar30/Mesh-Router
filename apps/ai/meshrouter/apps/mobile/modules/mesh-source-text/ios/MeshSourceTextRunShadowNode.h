#pragma once

#include <react/renderer/components/MeshSourceTextSpec/EventEmitters.h>
#include <react/renderer/components/MeshSourceTextSpec/Props.h>
#include <react/renderer/components/MeshSourceTextSpec/States.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>

namespace facebook::react {
extern const char MeshSourceTextRunComponentName[];

using MeshSourceTextRunShadowNode =
    ConcreteViewShadowNode<MeshSourceTextRunComponentName, MeshSourceTextRunProps,
                           MeshSourceTextRunEventEmitter, MeshSourceTextRunState>;
} // namespace facebook::react
