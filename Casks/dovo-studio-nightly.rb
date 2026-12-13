cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1289"
  sha256 "f8c775c9bd8df076d795901031f9874a2b05eb5401e6ec1ed6964f3409d7b416"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1289/Dovo-Studio-Nightly-0.0.9-nightly.1289-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
