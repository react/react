let activeDrag = null;

function Editor() {
  const handleDrop = () => {
    const internal = activeDrag;
    activeDrag = null;
    if (internal) {
      console.log('moved', internal.id);
    }
  };
  return <div onDrop={handleDrop} />;
}

export const FIXTURE_ENTRYPOINT = {
  fn: Editor,
  params: [],
  isComponent: true,
};
