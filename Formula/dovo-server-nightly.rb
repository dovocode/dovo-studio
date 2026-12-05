class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1183"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1183/Dovo-Server-Nightly-0.0.9-nightly.1183-macos-arm64.tar.gz"
      sha256 "f817f1be79b6394295a85f50fbd9aa760b23e5ee7a51f26e6fab5141f1e7eb61"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1183/Dovo-Server-Nightly-0.0.9-nightly.1183-linux-arm64.tar.gz"
      sha256 "64176a83a853233e62a3b9f13492315cdf833bfd7a8b596df751e7cfbd28b7f1"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1183/Dovo-Server-Nightly-0.0.9-nightly.1183-linux-x64.tar.gz"
      sha256 "d13178d20e4ceb1599b7d581c62664135e5ca8ac73aa57ecfa363df18ba1a620"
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
