class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1324"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1324/Dovo-Server-Nightly-0.0.9-nightly.1324-macos-arm64.tar.gz"
      sha256 "18a382e69d901847dac4a32e34e142f7018d54252841dfa28b42529739c0f8b6"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1324/Dovo-Server-Nightly-0.0.9-nightly.1324-linux-arm64.tar.gz"
      sha256 "b26d0ddb3b3d2ccb994e4eb64f95383ea15f4d1e70a30f54123200e4e118fda4"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1324/Dovo-Server-Nightly-0.0.9-nightly.1324-linux-x64.tar.gz"
      sha256 "6e1663e7a4b5346bf83449fdd1e2cc4cd18f3e1872498a297fb4753d4eb0582f"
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
