class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1446"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1446/Dovo-Server-Nightly-0.0.9-nightly.1446-macos-arm64.tar.gz"
      sha256 "7d3c623cda1d207b52f8d605e9c5e4923af9cd2bffcf327cd1b0d2824d98e849"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1446/Dovo-Server-Nightly-0.0.9-nightly.1446-linux-arm64.tar.gz"
      sha256 "a6a61aedb87679505b4d0741ed839ce3aba8bd1fcb4978f60298928a37761650"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1446/Dovo-Server-Nightly-0.0.9-nightly.1446-linux-x64.tar.gz"
      sha256 "640db2147ad564adecf3e7d13b794039f7ebb57f9359a557b525e3a96c333ddc"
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
