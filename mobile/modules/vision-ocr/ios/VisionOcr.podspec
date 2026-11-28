Pod::Spec.new do |s|
  s.name           = 'VisionOcr'
  s.version        = '1.0.0'
  s.summary        = 'On-device receipt OCR (Apple Vision + VisionKit). No network.'
  s.description    = 'Document scanner + text recognition, fully on-device.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # Foundation Models は iOS 26+。古い OS で起動時に落ちないよう弱リンクする。
  s.weak_frameworks = 'FoundationModels'
  s.frameworks = 'Vision', 'VisionKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.swift_version  = '5.9'
  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
