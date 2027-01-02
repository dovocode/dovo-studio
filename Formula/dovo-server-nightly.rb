class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1526"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1526/Dovo-Server-Nightly-0.0.9-nightly.1526-macos-arm64.tar.gz"
      sha256 "9f822d1aa2ecde5fb208352a8928dd6600f6a186f6bdf7aa3b82289a81cfad2b"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1526/Dovo-Server-Nightly-0.0.9-nightly.1526-linux-arm64.tar.gz"
      sha256 "ed57358277159b0ff4ee3b520c19b41509f16ab1527575df9612236554d148cc"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1526/Dovo-Server-Nightly-0.0.9-nightly.1526-linux-x64.tar.gz"
      sha256 "e93827bff4680a228c027191a94f4bcd3aef5f1251d3aacc5a57cbd57aaa3ca6"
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
