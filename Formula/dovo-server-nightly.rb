class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1132"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1132/Dovo-Server-Nightly-0.0.9-nightly.1132-macos-arm64.tar.gz"
      sha256 "839cf78a450bb2f6242d47f7d0988108176d3710c4609e8132594df55e69704d"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1132/Dovo-Server-Nightly-0.0.9-nightly.1132-linux-arm64.tar.gz"
      sha256 "ee137ca82dfc664aa06c48b4bf69eb7850070160e9f4ace825c56eeb862e99e2"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1132/Dovo-Server-Nightly-0.0.9-nightly.1132-linux-x64.tar.gz"
      sha256 "6e374c501225976962511decb68f38bbfd6d1d634c5bc7e0fc3a1c559a1fdb5c"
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
