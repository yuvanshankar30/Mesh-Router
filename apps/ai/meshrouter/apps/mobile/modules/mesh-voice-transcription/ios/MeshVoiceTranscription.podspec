Pod::Spec.new do |s|
  s.name = 'MeshVoiceTranscription'
  s.version = '1.0.0'
  s.summary = 'Local recording conversion for MeshRouter dictation.'
  s.author = 'MeshRouter'
  s.homepage = 'https://github.com/yuvanshankar30/Mesh-Router'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.frameworks = 'AudioToolbox'
end
