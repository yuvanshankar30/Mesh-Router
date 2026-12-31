#pragma once

#include "HybridMeshHighlightsSpec.hpp"

namespace margelo::nitro::meshhighlights {

class HybridMeshHighlights : public HybridMeshHighlightsSpec {
public:
  HybridMeshHighlights() : HybridObject(TAG) {}

  std::optional<std::shared_ptr<ArrayBuffer>> tokenize(SourceText source,
                                                       double language) override;
};

} // namespace margelo::nitro::meshhighlights
