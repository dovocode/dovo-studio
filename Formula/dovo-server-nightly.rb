class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1280"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1280/Dovo-Server-Nightly-0.0.9-nightly.1280-macos-arm64.tar.gz"
      sha256 "142691b7808f933636f3138dfe77cd4dcaca62dccda092264086db6847ef0b6c"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1280/Dovo-Server-Nightly-0.0.9-nightly.1280-linux-arm64.tar.gz"
      sha256 "85e0bc9bcb530f70001713cd339d87797aa63b2cdab190edc56c8b34d08e3e10"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1280/Dovo-Server-Nightly-0.0.9-nightly.1280-linux-x64.tar.gz"
      sha256 "e9c28cd59af01d8c461219e9855c890a006856e9a3071784a22209e64000f9f0"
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
