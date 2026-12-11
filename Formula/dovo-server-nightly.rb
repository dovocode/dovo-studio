class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1253"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1253/Dovo-Server-Nightly-0.0.9-nightly.1253-macos-arm64.tar.gz"
      sha256 "f1c94d6c73dcfdc23a2d588004073f0466801dfc0d7c9cb156a84c7852510624"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1253/Dovo-Server-Nightly-0.0.9-nightly.1253-linux-arm64.tar.gz"
      sha256 "3295925e99dd8980584a9d0b9457e800f49f60d76d22ca608fcd5eb0c1c74843"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1253/Dovo-Server-Nightly-0.0.9-nightly.1253-linux-x64.tar.gz"
      sha256 "b1b18c37965886bae828ba48616bad0ea3d35a5806a08ea5c4400a88e0088809"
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
