class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1195"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1195/Dovo-Server-Nightly-0.0.9-nightly.1195-macos-arm64.tar.gz"
      sha256 "4915a0a4a7985c5dfb2b68158d368e295cf29259503ecb9a91a02e284459372a"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1195/Dovo-Server-Nightly-0.0.9-nightly.1195-linux-arm64.tar.gz"
      sha256 "a2b0a9a8ac61d98f43a6ce4ab65ca1ba1d3ac4732447e95890fba99618b7c9bc"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1195/Dovo-Server-Nightly-0.0.9-nightly.1195-linux-x64.tar.gz"
      sha256 "f0d7ab5c9686ae5bb6672e34bb343571b1f0d385441e8cd1e002ff83569c99f7"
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
