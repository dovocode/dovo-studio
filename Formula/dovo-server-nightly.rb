class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1141"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1141/Dovo-Server-Nightly-0.0.9-nightly.1141-macos-arm64.tar.gz"
      sha256 "a94917ea819bec4f85bc6d9d85392976124d406eeeba74c41b335a6d35785222"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1141/Dovo-Server-Nightly-0.0.9-nightly.1141-linux-arm64.tar.gz"
      sha256 "23ac29de558cc0d40944fe433683b247cf2c2a69a45cdc01d69e781c0717fbc8"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1141/Dovo-Server-Nightly-0.0.9-nightly.1141-linux-x64.tar.gz"
      sha256 "ab789d3fe427421127a48a3d019234f9416b781e886625aa9bf4427369bcfd42"
    end
  end
  def install
    libexec.install Dir["*"]
    bin.install_symlink libexec/"bin/dovo-server-nightly"
  end
  def caveats
    <<~EOS
      Configure: dovo-server-nightly setup
      Start:     dovo-server-nightly start
      Pair:      dovo-server-nightly pair
      Finish active work and stop before upgrading, then start again.
      Data is stored in ~/.dovo by default and is never removed by uninstall.
      This formula does not register an automatic login service.
    EOS
  end
  test do
    assert_match "Usage:", shell_output("#{bin}/dovo-server-nightly --help")
  end
end
