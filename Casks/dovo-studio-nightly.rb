cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1203"
  sha256 "46c42ac49b291d5d364f44fc7f3adc74bcea4dd1fa463eba8d4b80eae2b62cb8"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1203/Dovo-Studio-Nightly-0.0.9-nightly.1203-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
