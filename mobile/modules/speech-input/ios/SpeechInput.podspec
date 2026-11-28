Pod::Spec.new do |s|
  s.name           = 'SpeechInput'
  s.version        = '1.0.0'
  s.summary        = 'On-device speech recognition (no network).'
  s.description    = 'SFSpeechRecognizer with requiresOnDeviceRecognition for expense voice input.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Speech', 'AVFoundation'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.swift_version  = '5.9'
  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
