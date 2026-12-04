class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1167"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1167/Dovo-Server-Nightly-0.0.9-nightly.1167-macos-arm64.tar.gz"
      sha256 "6804ac6d0599d6b8c4e1c9976c8620a3288a708a130226dc461371098c9fee1a"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1167/Dovo-Server-Nightly-0.0.9-nightly.1167-linux-arm64.tar.gz"
      sha256 "bf1d7975193caf0ef13593e40974eabae2d377999865613fe4419a3d740427ad"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1167/Dovo-Server-Nightly-0.0.9-nightly.1167-linux-x64.tar.gz"
      sha256 "168e87cdf4e736e341471c87c2ba5b2d0e60ad6a92681448768f5ae9763b14dc"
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
