cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1257"
  sha256 "c5b9cd6fb34a762b338db9a73b8f8a0f9b46cd4debe3f90c1aace410ed4ad524"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1257/Dovo-Studio-Nightly-0.0.9-nightly.1257-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
