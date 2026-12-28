Pod::Spec.new do |s|
  s.name = "MeshRouterDictation"
  s.version = "1.0.0"
  s.summary = "Turns speech into text with the owner's Groq key."
  s.description = s.summary
  s.author = "MeshRouter"
  s.homepage = "https://meshrouter.example.com"
  s.license = { :type => "MIT" }
  s.platforms = { :ios => "18.0" }
  s.source = { :git => "" }
  s.static_framework = true
  s.dependency "ExpoModulesCore"
  s.source_files = "**/*.swift"
end
